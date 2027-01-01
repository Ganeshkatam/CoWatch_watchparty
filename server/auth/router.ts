import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import config from "../config.ts";
import { postgres as defaultPostgres } from "../utils/postgres.ts";
import { consumeAuthRateLimit, getClientIp } from "../utils/rateLimit.ts";
import { getPlatformSettings } from "../utils/platformSettings.ts";
import { sendDuplicateSignupSecurityAlert } from "../notifications/securityAlerts.ts";
import {
  constantTimeEqual,
  createPkcePair,
  generateOpaqueToken,
  sha256Hex,
  type AuthAudience,
} from "./crypto.ts";
import { createAuthRepository } from "./repository.ts";
import {
  AuthServiceError,
  createAuthService,
  toPublicUser,
  type AuthEmailEvent,
  type IssuedSession,
} from "./service.ts";

export const CUSTOMER_SESSION_COOKIE = "cw_sid";
export const ADMIN_SESSION_COOKIE = "cw_admin_sid";
const CUSTOMER_CSRF_COOKIE = "cw_csrf";
const ADMIN_CSRF_COOKIE = "cw_admin_csrf";
const OAUTH_STATE_COOKIE = "cw_oauth_state";

export interface AuthRouterDeps {
  postgres?: Pool | null;
  sendAuthEmail?: (event: AuthEmailEvent) => Promise<void>;
  service?: ReturnType<typeof createAuthService>;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        // Ignore malformed percent-encoding instead of crashing request handler with URIError
      }
    }
  }
  return out;
}

function cookieNameFor(audience: AuthAudience): string {
  return audience === "admin" ? ADMIN_SESSION_COOKIE : CUSTOMER_SESSION_COOKIE;
}

function csrfCookieNameFor(audience: AuthAudience): string {
  return audience === "admin" ? ADMIN_CSRF_COOKIE : CUSTOMER_CSRF_COOKIE;
}

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  for (const raw of config.ALLOWED_ORIGINS || []) {
    try { allowed.add(new URL(raw).origin); } catch { /* ignore */ }
  }
  if (config.APP_URL) {
    try { allowed.add(new URL(config.APP_URL).origin); } catch { /* ignore */ }
  }
  return allowed;
}

function isProdEnv(): boolean {
  return (process.env.NODE_ENV?.trim() || config.NODE_ENV || "production") === "production";
}

function isOriginAllowed(req: Request): boolean {
  if (!isProdEnv()) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return buildAllowedOrigins().has(new URL(origin).origin);
  } catch {
    return false;
  }
}

function setSessionCookies(res: Response, audience: AuthAudience, issued: IssuedSession): void {
  const isProd = isProdEnv();
  const maxAgeSec = Math.max(
    0,
    Math.floor((new Date(issued.session.abs_expires_at).getTime() - Date.now()) / 1000),
  );
  const baseAttrs = ["Path=/", "SameSite=Lax", `Max-Age=${maxAgeSec}`];
  if (isProd) baseAttrs.push("Secure");

  res.append(
    "Set-Cookie",
    [`${cookieNameFor(audience)}=${encodeURIComponent(issued.sessionToken)}`, "HttpOnly", ...baseAttrs].join("; "),
  );
  res.append(
    "Set-Cookie",
    [`${csrfCookieNameFor(audience)}=${encodeURIComponent(issued.csrfToken)}`, ...baseAttrs].join("; "),
  );
}

function clearSessionCookies(res: Response, audience: AuthAudience): void {
  const isProd = isProdEnv();
  const secure = isProd ? "; Secure" : "";
  res.append("Set-Cookie", `${cookieNameFor(audience)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
  res.append("Set-Cookie", `${csrfCookieNameFor(audience)}=; Path=/; SameSite=Lax; Max-Age=0${secure}`);
}

function verifyCsrf(req: Request, expectedHash: string): boolean {
  const headerToken = req.headers["x-csrf-token"];
  if (typeof headerToken !== "string" || headerToken.length < 16) return false;
  return constantTimeEqual(sha256Hex(headerToken.trim()), expectedHash);
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof AuthServiceError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  console.error("[AuthRouter] Unexpected error:", err);
  res.status(500).json({ error: "Authentication service error.", code: "AUTH_ERROR" });
}

function defaultEnqueueEmail(pool: Pool) {
  return async (event: AuthEmailEvent): Promise<void> => {
    if (event.type === "duplicate_signup") {
      await sendDuplicateSignupSecurityAlert({
        email: event.email,
        ipAddress: event.ipAddress,
        userAgent: event.userAgent,
        attemptedAt: new Date(),
      });
      return;
    }
    if (!event.userId) {
      throw new Error("AUTH_EMAIL_REQUIRES_USER_ID");
    }
    const templateKey =
      event.type === "verify_email"
        ? "AUTH_VERIFY_EMAIL"
        : event.type === "reset_password"
          ? "AUTH_RESET_PASSWORD"
          : "AUTH_SECURITY_ALERT";
    const payload =
      event.type === "security_alert"
        ? { eventTitle: event.eventTitle || "Security Alert", message: event.message || "", actionUrl: event.actionUrl }
        : { actionUrl: event.actionUrl };
    const idempotencyKey = `auth:${event.type}:${event.userId}:${Date.now()}`;
    await pool.query(
      `INSERT INTO public.email_outbox (
         user_id, recipient_email, template_key, payload, delivery_profile, status, provider_idempotency_key
       ) VALUES ($1::uuid, $2, $3, $4::jsonb, 'transactional_security', 'PENDING', $5)`,
      [event.userId, event.email, templateKey, JSON.stringify(payload), idempotencyKey.slice(0, 256)],
    );
  };
}

export function createAuthRouter(deps: AuthRouterDeps = {}): Router {
  const router = Router();
  const pool = deps.postgres !== undefined ? deps.postgres : defaultPostgres;

  const getService = (res: Response) => {
    if (deps.service) return deps.service;
    if (!pool) {
      res.status(503).json({ error: "Database unavailable.", code: "DATABASE_UNAVAILABLE" });
      return null;
    }
    const rpOrigins = config.AUTH_RP_ORIGINS
      ? String(config.AUTH_RP_ORIGINS).split(",").map((s) => s.trim()).filter(Boolean)
      : Array.from(buildAllowedOrigins());
    const adminOrigin = (config.ALLOWED_ORIGINS || []).find((o) => {
      try { return new URL(o).hostname.startsWith("admin."); } catch { return false; }
    });
    const repo = createAuthRepository(pool);
    return createAuthService({
      repo,
      config: {
        sessionIdleSec: Number(config.AUTH_SESSION_IDLE_SEC) || 86400,
        sessionAbsSec: Number(config.AUTH_SESSION_ABS_SEC) || 2592000,
        adminSessionIdleSec: Number(config.AUTH_ADMIN_SESSION_IDLE_SEC) || 1800,
        adminSessionAbsSec: Number(config.AUTH_ADMIN_SESSION_ABS_SEC) || 43200,
        totpEncryptionKey: String(config.AUTH_TOTP_ENCRYPTION_KEY || ""),
        rpId: String(config.AUTH_RP_ID || "cowatch.grkone.in"),
        rpName: String(config.AUTH_RP_NAME || "CoWatch"),
        rpOrigins,
        appUrl: String(config.APP_URL || "https://cowatch.grkone.in"),
        adminUrl: adminOrigin,
        googleClientId: config.GOOGLE_CLIENT_ID || undefined,
        googleClientSecret: config.GOOGLE_CLIENT_SECRET || undefined,
        googleRedirectUri: config.GOOGLE_REDIRECT_URI || undefined,
      },
      sendAuthEmail: deps.sendAuthEmail ?? defaultEnqueueEmail(pool),
    });
  };

  const enforceRateLimit = async (res: Response, key: string, max: number, windowSec: number): Promise<boolean> => {
    const rl = await consumeAuthRateLimit(key, max, windowSec, { db: pool });
    if (rl.backendUnavailable) {
      res.status(503).json({ error: "Authentication rate limiting unavailable.", code: "RATE_LIMIT_UNAVAILABLE" });
      return false;
    }
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSeconds));
      res.status(429).json({ error: "Too many attempts. Please try again later.", code: "RATE_LIMITED" });
      return false;
    }
    return true;
  };

  const requireSession = async (
    req: Request,
    res: Response,
    audience: AuthAudience,
    options?: { allowMfaPending?: boolean; requireCsrf?: boolean },
  ) => {
    const svc = getService(res);
    if (!svc) return null;
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[cookieNameFor(audience)];
    if (!rawToken) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
      return null;
    }
    const resolved = await svc.validateSession(rawToken, audience, {
      allowMfaPending: options?.allowMfaPending,
      requireAdminMembership: audience === "admin",
    });
    if (!resolved) {
      clearSessionCookies(res, audience);
      res.status(401).json({ error: "Session expired or invalid.", code: "UNAUTHORIZED" });
      return null;
    }
    if (options?.requireCsrf && !verifyCsrf(req, resolved.session.csrf_token_hash)) {
      res.status(403).json({ error: "Invalid or missing CSRF token.", code: "CSRF_INVALID" });
      return null;
    }
    return { svc, ...resolved };
  };

  // ── Shared / Customer Auth Routes (`/api/auth/*`) ─────────────────────────
  router.post("/api/auth/register", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `register:ip:${ip}`, 10, 15 * 60))) return;
    const platformSettings = await getPlatformSettings(pool);
    if (platformSettings.maintenance_mode) {
      res.status(503).json({ error: "CoWatch is currently undergoing maintenance. Please try again soon.", code: "MAINTENANCE_MODE" });
      return;
    }
    if (!platformSettings.allow_new_registrations) {
      res.status(403).json({ error: "New account sign-ups are currently paused.", code: "REGISTRATIONS_PAUSED" });
      return;
    }
    const svc = getService(res);
    if (!svc) return;
    try {
      const result = await svc.register({
        email: String(req.body?.email || ""),
        password: String(req.body?.password || ""),
        dateOfBirth: typeof req.body?.dateOfBirth === "string" ? req.body.dateOfBirth : undefined,
        displayName: typeof req.body?.displayName === "string" ? req.body.displayName : undefined,
        username: typeof req.body?.username === "string" ? req.body.username : undefined,
        termsAgreed: Boolean(req.body?.termsAgreed),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/login", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ip = getClientIp(req);
    const emailKey = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
    if (!(await enforceRateLimit(res, `login:ip:${ip}`, 20, 15 * 60))) return;
    if (emailKey && !(await enforceRateLimit(res, `login:email:${emailKey}`, 10, 15 * 60))) return;
    const svc = getService(res);
    if (!svc) return;
    try {
      const issued = await svc.loginCustomer({
        email: String(req.body?.email || ""),
        password: String(req.body?.password || ""),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setSessionCookies(res, "customer", issued);
      res.json({
        user: issued.user,
        csrfToken: issued.csrfToken,
        mfaPending: issued.mfaPending,
        mfaEnrolled: issued.mfaEnrolled,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/logout", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[CUSTOMER_SESSION_COOKIE];
    const svc = getService(res);
    if (svc && rawToken) {
      const resolved = await svc.validateSession(rawToken, "customer", { allowMfaPending: true });
      if (resolved) {
        if (!verifyCsrf(req, resolved.session.csrf_token_hash)) {
          res.status(403).json({ error: "Invalid CSRF token.", code: "CSRF_INVALID" });
          return;
        }
        await svc.logout(rawToken, "customer").catch(() => undefined);
      }
    }
    clearSessionCookies(res, "customer");
    res.json({ ok: true });
  });

  router.post("/api/auth/logout-all", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ctx = await requireSession(req, res, "customer", { requireCsrf: true });
    if (!ctx) return;
    await ctx.svc.logoutAll(ctx.user.id, "customer");
    clearSessionCookies(res, "customer");
    res.json({ ok: true });
  });

  const readMatchingCsrfCookie = (req: Request, audience: AuthAudience, csrfTokenHash: string): string | undefined => {
    const rawCsrf = parseCookies(req.headers.cookie)[csrfCookieNameFor(audience)];
    if (rawCsrf && rawCsrf.length >= 16 && constantTimeEqual(sha256Hex(rawCsrf), csrfTokenHash)) {
      return rawCsrf;
    }
    return undefined;
  };

  router.get("/api/auth/session", async (req: Request, res: Response) => {
    const ctx = await requireSession(req, res, "customer");
    if (!ctx) return;
    const csrfToken = readMatchingCsrfCookie(req, "customer", ctx.session.csrf_token_hash);
    res.json({
      user: toPublicUser(ctx.user),
      sessionId: ctx.session.id,
      idleExpiresAt: ctx.session.idle_expires_at,
      absExpiresAt: ctx.session.abs_expires_at,
      ...(csrfToken ? { csrfToken } : {}),
    });
  });

  router.get("/api/auth/sessions", async (req: Request, res: Response) => {
    const ctx = await requireSession(req, res, "customer");
    if (!ctx) return;
    res.json({ sessions: await ctx.svc.listSessions(ctx.user.id, ctx.session.id) });
  });

  router.delete("/api/auth/sessions/:id", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ctx = await requireSession(req, res, "customer", { requireCsrf: true });
    if (!ctx) return;
    const ok = await ctx.svc.revokeSession(ctx.user.id, req.params.id);
    res.status(ok ? 200 : 404).json({ ok });
  });

  router.post("/api/auth/email/verify", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    try {
      res.json(await svc.verifyEmail(String(req.body?.token || "")));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/email/resend", async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `resend:ip:${ip}`, 5, 10 * 60))) return;
    const svc = getService(res);
    if (!svc) return;
    try {
      res.json(await svc.resendVerification(String(req.body?.email || "")));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/password/forgot", async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `forgot:ip:${ip}`, 8, 15 * 60))) return;
    const svc = getService(res);
    if (!svc) return;
    const audience: AuthAudience = req.body?.audience === "admin" ? "admin" : "customer";
    try {
      res.json(await svc.forgotPassword(String(req.body?.email || ""), audience));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/password/reset", async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `reset:ip:${ip}`, 10, 15 * 60))) return;
    const svc = getService(res);
    if (!svc) return;
    try {
      res.json(await svc.resetPassword(String(req.body?.token || ""), String(req.body?.password || "")));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/password/change", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const audience: AuthAudience = req.body?.audience === "admin" ? "admin" : "customer";
    const ctx = await requireSession(req, res, audience, { requireCsrf: true });
    if (!ctx) return;
    try {
      res.json(await ctx.svc.changePassword({
        user: ctx.user,
        session: ctx.session,
        currentPassword: String(req.body?.currentPassword || ""),
        newPassword: String(req.body?.newPassword || ""),
      }));
    } catch (err) {
      handleError(res, err);
    }
  });

  // ── MFA Routes (TOTP, WebAuthn Passkeys, Recovery Codes) ──────────────────
  // Security boundary: never read auth audience from URL query parameters.
  const resolveMfaAudience = (req: Request): AuthAudience =>
    req.body?.audience === "admin" ? "admin" : "customer";

  router.post("/api/auth/mfa/verify", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `customer:mfa:ip:${ip}`, 10, 10 * 60))) return;
    const ctx = await requireSession(req, res, "customer", { allowMfaPending: true, requireCsrf: true });
    if (!ctx) return;
    if (!(await enforceRateLimit(res, `customer:mfa:uid:${ctx.user.id}`, 10, 10 * 60))) return;
    const method = req.body?.method === "recovery_code" ? "recovery_code" : "totp";
    try {
      const issued = await ctx.svc.completeCustomerMfa({
        pendingSession: ctx.session,
        user: ctx.user,
        method,
        code: String(req.body?.code || ""),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setSessionCookies(res, "customer", issued);
      res.json({ user: issued.user, csrfToken: issued.csrfToken, mfaPending: false });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/totp/enroll", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const ctx = await requireSession(req, res, resolveMfaAudience(req), { allowMfaPending: true, requireCsrf: true });
    if (!ctx) return;
    try {
      res.json(
        await ctx.svc.enrollTotp(
          ctx.user,
          typeof req.body?.deviceName === "string" ? req.body.deviceName : undefined,
          ctx.session,
        ),
      );
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/totp/verify", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `mfa:ip:${ip}`, 15, 10 * 60))) return;
    const audience = resolveMfaAudience(req);
    const ctx = await requireSession(req, res, audience, { allowMfaPending: true, requireCsrf: true });
    if (!ctx) return;
    try {
      const result = await ctx.svc.confirmTotpEnrollment({
        user: ctx.user,
        session: ctx.session,
        code: String(req.body?.code || ""),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      if (result.rotated) {
        setSessionCookies(res, audience, result.rotated);
      }
      res.json({ verified: true, recoveryCodes: result.recoveryCodes, csrfToken: result.rotated?.csrfToken });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/passkey/register/options", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const ctx = await requireSession(req, res, resolveMfaAudience(req), { allowMfaPending: true, requireCsrf: true });
    if (!ctx) return;
    try {
      res.json(await ctx.svc.createPasskeyRegistrationOptions(ctx.user, ctx.session));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/passkey/register/verify", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const audience = resolveMfaAudience(req);
    const ctx = await requireSession(req, res, audience, { allowMfaPending: true, requireCsrf: true });
    if (!ctx) return;
    try {
      const result = await ctx.svc.verifyPasskeyRegistration({
        user: ctx.user,
        session: ctx.session,
        expectedChallenge: String(req.body?.expectedChallenge || ""),
        response: req.body?.response,
        deviceName: typeof req.body?.deviceName === "string" ? req.body.deviceName : undefined,
      });
      if (result.rotated) setSessionCookies(res, audience, result.rotated);
      res.json({ verified: true, authenticatorId: result.authenticatorId, csrfToken: result.rotated?.csrfToken });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/passkey/auth/options", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    try {
      const audience = resolveMfaAudience(req);
      const cookies = parseCookies(req.headers.cookie);
      const rawToken = cookies[cookieNameFor(audience)];
      const existing = rawToken ? await svc.validateSession(rawToken, audience, { allowMfaPending: true }) : null;
      res.json(await svc.createPasskeyAuthenticationOptions(existing?.user.id ?? null));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/passkey/auth/verify", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `passkey:ip:${ip}`, 20, 10 * 60))) return;
    const svc = getService(res);
    if (!svc) return;
    const audience = resolveMfaAudience(req);
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[cookieNameFor(audience)];
    const pending = rawToken ? await svc.validateSession(rawToken, audience, { allowMfaPending: true }) : null;
    if (pending && !verifyCsrf(req, pending.session.csrf_token_hash)) {
      res.status(403).json({ error: "Invalid CSRF token.", code: "CSRF_INVALID" });
      return;
    }
    try {
      const issued = await svc.verifyPasskeyAuthentication({
        expectedChallenge: String(req.body?.expectedChallenge || ""),
        response: req.body?.response,
        audience,
        pendingSession: pending?.session ?? null,
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setSessionCookies(res, audience, issued);
      res.json({ user: issued.user, csrfToken: issued.csrfToken, adminRole: issued.adminRole });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/recovery-codes/regenerate", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const ctx = await requireSession(req, res, resolveMfaAudience(req), { requireCsrf: true });
    if (!ctx) return;
    try {
      res.json(await ctx.svc.regenerateRecoveryCodes(ctx.user.id));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/mfa/disable", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) { res.status(403).json({ error: "Origin not allowed." }); return; }
    const ctx = await requireSession(req, res, resolveMfaAudience(req), { requireCsrf: true });
    if (!ctx) return;
    try {
      res.json(await ctx.svc.disableAuthenticator(ctx.user, String(req.body?.authenticatorId || "")));
    } catch (err) {
      handleError(res, err);
    }
  });

  // ── Google OAuth 2.0 PKCE (customer identity) ─────────────────────────────
  router.get("/api/auth/google/start", (_req: Request, res: Response) => {
    if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_REDIRECT_URI) {
      res.status(503).json({ error: "Google sign-in is not configured.", code: "GOOGLE_OAUTH_NOT_CONFIGURED" });
      return;
    }
    const state = generateOpaqueToken(24);
    const { codeVerifier, codeChallenge } = createPkcePair();
    const statePayload = Buffer.from(JSON.stringify({ state, codeVerifier }), "utf8").toString("base64url");
    const secure = isProdEnv() ? "; Secure" : "";
    res.append("Set-Cookie", `${OAUTH_STATE_COOKIE}=${encodeURIComponent(statePayload)}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);

    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", config.GOOGLE_CLIENT_ID);
    authUrl.searchParams.set("redirect_uri", config.GOOGLE_REDIRECT_URI);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("prompt", "select_account");
    res.redirect(302, authUrl.toString());
  });

  router.get("/api/auth/google/callback", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    const cookies = parseCookies(req.headers.cookie);
    const rawCookie = cookies[OAUTH_STATE_COOKIE];
    res.append("Set-Cookie", `${OAUTH_STATE_COOKIE}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0`);

    let parsedState: { state: string; codeVerifier: string } | null = null;
    try {
      if (rawCookie) parsedState = JSON.parse(Buffer.from(rawCookie, "base64url").toString("utf8"));
    } catch {
      parsedState = null;
    }
    const targetBase = String(config.APP_URL || "https://cowatch.grkone.in").replace(/\/$/, "");
    if (!parsedState || typeof req.query.state !== "string" || typeof req.query.code !== "string" || !constantTimeEqual(parsedState.state, req.query.state)) {
      res.redirect(302, `${targetBase}/login?auth_error=oauth_state_invalid`);
      return;
    }
    try {
      const issued = await svc.completeGoogleLogin({
        code: req.query.code,
        codeVerifier: parsedState.codeVerifier,
        redirectUri: String(config.GOOGLE_REDIRECT_URI || ""),
        ipAddress: getClientIp(req),
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setSessionCookies(res, "customer", issued);
      res.redirect(302, `${targetBase}/?auth=ok`);
    } catch (err) {
      const codeParam = err instanceof AuthServiceError ? err.code : "oauth_failed";
      res.redirect(302, `${targetBase}/login?auth_error=${encodeURIComponent(codeParam)}`);
    }
  });

  // ── Dedicated Admin Auth Routes (`/api/admin/auth/*`, mandatory MFA) ──────
  router.post("/api/admin/auth/login", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ip = getClientIp(req);
    const emailKey = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
    if (!(await enforceRateLimit(res, `admin:login:ip:${ip}`, 10, 15 * 60))) return;
    if (emailKey && !(await enforceRateLimit(res, `admin:login:email:${emailKey}`, 6, 15 * 60))) return;
    const svc = getService(res);
    if (!svc) return;
    try {
      const issued = await svc.loginAdminStep1({
        email: String(req.body?.email || ""),
        password: String(req.body?.password || ""),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setSessionCookies(res, "admin", issued);
      res.json({
        user: issued.user,
        csrfToken: issued.csrfToken,
        mfaPending: true,
        mfaEnrolled: issued.mfaEnrolled,
        role: issued.adminRole,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/admin/auth/mfa/verify", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const ip = getClientIp(req);
    if (!(await enforceRateLimit(res, `admin:mfa:ip:${ip}`, 10, 10 * 60))) return;
    const ctx = await requireSession(req, res, "admin", { allowMfaPending: true, requireCsrf: true });
    if (!ctx) return;
    const method = req.body?.method === "recovery_code" ? "recovery_code" : "totp";
    try {
      const issued = await ctx.svc.completeAdminMfa({
        pendingSession: ctx.session,
        user: ctx.user,
        method,
        code: String(req.body?.code || ""),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setSessionCookies(res, "admin", issued);
      // Enforce max_admin_concurrent_sessions by revoking the oldest active admin sessions
      const settings = await getPlatformSettings(pool);
      if (pool && settings.max_admin_concurrent_sessions >= 1) {
        await pool.query(
          `UPDATE app_auth.user_sessions
           SET revoked_at = clock_timestamp(), revoked_reason = 'max_concurrent_sessions'
           WHERE id IN (
             SELECT id FROM app_auth.user_sessions
             WHERE user_id = $1::uuid
               AND audience = 'admin'
               AND revoked_at IS NULL
               AND idle_expires_at > clock_timestamp()
             ORDER BY created_at DESC
             OFFSET $2::int
           )`,
          [ctx.user.id, settings.max_admin_concurrent_sessions],
        ).catch(() => undefined);
      }
      res.json({ user: issued.user, csrfToken: issued.csrfToken, role: issued.adminRole, mfaPending: false });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/api/admin/auth/session", async (req: Request, res: Response) => {
    const ctx = await requireSession(req, res, "admin", { allowMfaPending: true });
    if (!ctx) return;
    const csrfToken = readMatchingCsrfCookie(req, "admin", ctx.session.csrf_token_hash);
    const mfaEnrolled = await ctx.svc.hasVerifiedAuthenticator(ctx.user.id);
    res.json({
      user: toPublicUser(ctx.user),
      role: ctx.adminRole,
      mfaPending: ctx.session.mfa_pending,
      mfaEnrolled,
      mfaVerifiedAt: ctx.session.mfa_verified_at,
      sessionId: ctx.session.id,
      idleExpiresAt: ctx.session.idle_expires_at,
      absExpiresAt: ctx.session.abs_expires_at,
      ...(csrfToken ? { csrfToken } : {}),
    });
  });

  router.post("/api/admin/auth/logout", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[ADMIN_SESSION_COOKIE];
    const svc = getService(res);
    if (svc && rawToken) {
      const resolved = await svc.validateSession(rawToken, "admin", { allowMfaPending: true });
      if (resolved) {
        if (!verifyCsrf(req, resolved.session.csrf_token_hash)) {
          res.status(403).json({ error: "Invalid CSRF token.", code: "CSRF_INVALID" });
          return;
        }
        await svc.logout(rawToken, "admin").catch(() => undefined);
      }
    }
    clearSessionCookies(res, "admin");
    res.json({ ok: true });
  });

  return router;
}
