import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import config from "../config.ts";
import { postgres as defaultPostgres } from "../utils/postgres.ts";
import { checkRateLimit, getClientIp, recordAttempt } from "../utils/rateLimit.ts";
import { sendDuplicateSignupSecurityAlert } from "../notifications/securityAlerts.ts";
import { generateOpaqueToken, type AuthAudience } from "./crypto.ts";
import { createAuthRepository } from "./repository.ts";
import {
  AuthServiceError,
  createAuthService,
  createPkcePair,
  toPublicUser,
  type AuthEmailEvent,
} from "./service.ts";

export interface AuthRouterDeps {
  postgres?: Pool | null;
  sendAuthEmail?: (event: AuthEmailEvent) => Promise<void>;
}

const CUSTOMER_COOKIE = "cw_rt";
const ADMIN_COOKIE = "cw_admin_rt";
const OAUTH_STATE_COOKIE = "cw_oauth_state";

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function getRefreshCookieName(audience: AuthAudience): string {
  return audience === "admin" ? ADMIN_COOKIE : CUSTOMER_COOKIE;
}

function parseAudience(raw: unknown): AuthAudience {
  return raw === "admin" ? "admin" : "customer";
}

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  for (const raw of config.ALLOWED_ORIGINS || []) {
    try {
      allowed.add(new URL(raw).origin);
    } catch {
      // ignore invalid
    }
  }
  if (config.APP_URL) {
    try {
      allowed.add(new URL(config.APP_URL).origin);
    } catch {
      // ignore invalid
    }
  }
  if (config.ADMIN_ORIGINS) {
    for (const raw of String(config.ADMIN_ORIGINS).split(",")) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        allowed.add(new URL(trimmed).origin);
      } catch {
        // ignore invalid
      }
    }
  }
  return allowed;
}

function isOriginAllowed(req: Request): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return buildAllowedOrigins().has(new URL(origin).origin);
  } catch {
    return false;
  }
}

function setRefreshCookie(res: Response, audience: AuthAudience, token: string, maxAgeSec: number): void {
  const parts = [
    `${getRefreshCookieName(audience)}=${encodeURIComponent(token)}`,
    "Path=/api/auth",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  if (config.AUTH_COOKIE_DOMAIN) parts.push(`Domain=${config.AUTH_COOKIE_DOMAIN}`);
  res.append("Set-Cookie", parts.join("; "));
}

function clearRefreshCookie(res: Response, audience: AuthAudience): void {
  setRefreshCookie(res, audience, "", 0);
}

function extractBearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) return null;
  const token = h.slice(7).trim();
  return token || null;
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

    const templateKey = event.type === "verify_email" ? "auth_verify_email" : "auth_reset_password";
    const idempotencyKey = `auth:${event.type}:${event.email}:${Date.now()}`;
    await pool.query(
      `INSERT INTO public.email_outbox (
         recipient_email, template_key, payload, delivery_profile, status, provider_idempotency_key
       ) VALUES ($1, $2, $3::jsonb, 'transactional_security', 'PENDING', $4)`,
      [
        event.email,
        templateKey,
        JSON.stringify({
          actionUrl: event.actionUrl,
          audience: event.audience,
        }),
        idempotencyKey.slice(0, 256),
      ],
    );
  };
}

export function createAuthRouter(deps: AuthRouterDeps = {}): Router {
  const router = Router();
  const pool = deps.postgres !== undefined ? deps.postgres : defaultPostgres;

  const getService = (res: Response) => {
    if (!pool) {
      res.status(503).json({ error: "Database unavailable.", code: "DATABASE_UNAVAILABLE" });
      return null;
    }
    if (!config.AUTH_JWT_SECRET || config.AUTH_JWT_SECRET.length < 32) {
      res.status(503).json({ error: "Custom auth JWT secret is not configured.", code: "AUTH_NOT_CONFIGURED" });
      return null;
    }
    const adminOrigin = config.ADMIN_ORIGINS
      ? String(config.ADMIN_ORIGINS).split(",").map((s) => s.trim()).find(Boolean)
      : undefined;
    const repo = createAuthRepository(pool);
    return createAuthService({
      repo,
      config: {
        jwtSecret: config.AUTH_JWT_SECRET,
        jwtIssuer: config.AUTH_JWT_ISSUER || "cowatch",
        accessTtlSec: Number(config.AUTH_ACCESS_TTL_SEC) || 900,
        refreshTtlSec: Number(config.AUTH_REFRESH_TTL_SEC) || 2592000,
        appUrl: config.APP_URL || "https://cowatch.grkone.in",
        adminUrl: adminOrigin,
        googleClientId: config.GOOGLE_CLIENT_ID || undefined,
        googleClientSecret: config.GOOGLE_CLIENT_SECRET || undefined,
        googleRedirectUri: config.GOOGLE_REDIRECT_URI || undefined,
      },
      sendAuthEmail: deps.sendAuthEmail ?? defaultEnqueueEmail(pool),
    });
  };

  router.post("/api/auth/signup", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const svc = getService(res);
    if (!svc) return;

    const ip = getClientIp(req) || "unknown";
    const rl = await checkRateLimit(`auth:signup:${ip}`, 10, 15 * 60);
    if (!rl.allowed) {
      res.status(429).json({ error: "Too many signup attempts. Please try again later.", code: "RATE_LIMITED" });
      return;
    }
    await recordAttempt(`auth:signup:${ip}`, 15 * 60);

    try {
      const result = await svc.signup({
        email: String(req.body?.email || ""),
        password: String(req.body?.password || ""),
        displayName: typeof req.body?.displayName === "string" ? req.body.displayName : undefined,
        username: typeof req.body?.username === "string" ? req.body.username : undefined,
        termsAgreed: Boolean(req.body?.termsAgreed),
        ageVerified: Boolean(req.body?.ageVerified),
        audience: parseAudience(req.body?.audience),
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/verify-email", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    try {
      const result = await svc.verifyEmail(String(req.body?.token || ""));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/resend-verification", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    const ip = getClientIp(req) || "unknown";
    const rl = await checkRateLimit(`auth:resend:${ip}`, 5, 10 * 60);
    if (!rl.allowed) {
      res.status(429).json({ error: "Please wait before requesting another email.", code: "RATE_LIMITED" });
      return;
    }
    await recordAttempt(`auth:resend:${ip}`, 10 * 60);
    try {
      const result = await svc.resendVerification(String(req.body?.email || ""), parseAudience(req.body?.audience));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/login", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const svc = getService(res);
    if (!svc) return;

    const ip = getClientIp(req) || "unknown";
    const emailKey = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
    const rlIp = await checkRateLimit(`auth:login:ip:${ip}`, 20, 15 * 60);
    const rlEmail = emailKey ? await checkRateLimit(`auth:login:email:${emailKey}`, 10, 15 * 60) : { allowed: true };
    if (!rlIp.allowed || !rlEmail.allowed) {
      res.status(429).json({ error: "Too many login attempts. Please try again later.", code: "RATE_LIMITED" });
      return;
    }
    await recordAttempt(`auth:login:ip:${ip}`, 15 * 60);
    if (emailKey) await recordAttempt(`auth:login:email:${emailKey}`, 15 * 60);

    try {
      const audience = parseAudience(req.body?.audience);
      const result = await svc.login({
        email: String(req.body?.email || ""),
        password: String(req.body?.password || ""),
        audience,
        ipAddress: ip,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setRefreshCookie(res, audience, result.refreshToken, Number(config.AUTH_REFRESH_TTL_SEC) || 2592000);
      res.json({
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        user: result.user,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/refresh", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const svc = getService(res);
    if (!svc) return;

    const audience = parseAudience(req.body?.audience || req.query.audience);
    const cookies = parseCookies(req.headers.cookie);
    const refreshToken = cookies[getRefreshCookieName(audience)] || "";
    try {
      const result = await svc.refresh({
        refreshToken,
        audience,
        ipAddress: getClientIp(req) || "unknown",
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setRefreshCookie(res, audience, result.refreshToken, Number(config.AUTH_REFRESH_TTL_SEC) || 2592000);
      res.json({
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        user: result.user,
      });
    } catch (err) {
      clearRefreshCookie(res, audience);
      handleError(res, err);
    }
  });

  router.post("/api/auth/logout", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const audience = parseAudience(req.body?.audience || req.query.audience);
    const cookies = parseCookies(req.headers.cookie);
    const refreshToken = cookies[getRefreshCookieName(audience)];
    clearRefreshCookie(res, audience);
    if (pool && refreshToken) {
      try {
        await createAuthRepository(pool).revokeSessionByHash((await import("./crypto.ts")).sha256Hex(refreshToken));
      } catch {
        // best-effort revoke
      }
    }
    res.json({ ok: true });
  });

  router.post("/api/auth/logout-all", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const svc = getService(res);
    if (!svc) return;
    const token = extractBearer(req);
    const audience = parseAudience(req.body?.audience);
    if (!token) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
      return;
    }
    try {
      const verified = await svc.verifySessionToken(token, audience);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired session.", code: "UNAUTHORIZED" });
        return;
      }
      await svc.logoutAll(verified.user.id);
      clearRefreshCookie(res, audience);
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/api/auth/me", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    const token = extractBearer(req);
    const audience = parseAudience(req.query.audience);
    if (!token) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
      return;
    }
    try {
      const verified = await svc.verifySessionToken(token, audience);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired session.", code: "UNAUTHORIZED" });
        return;
      }
      res.json({ user: toPublicUser(verified.user) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/forgot-password", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    const ip = getClientIp(req) || "unknown";
    const rl = await checkRateLimit(`auth:forgot:${ip}`, 8, 15 * 60);
    if (!rl.allowed) {
      res.status(429).json({ error: "Too many requests. Please try again later.", code: "RATE_LIMITED" });
      return;
    }
    await recordAttempt(`auth:forgot:${ip}`, 15 * 60);
    try {
      const result = await svc.forgotPassword(String(req.body?.email || ""), parseAudience(req.body?.audience));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/reset-password", async (req: Request, res: Response) => {
    const svc = getService(res);
    if (!svc) return;
    try {
      const result = await svc.resetPassword(String(req.body?.token || ""), String(req.body?.password || ""));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/api/auth/change-password", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Origin not allowed.", code: "ORIGIN_FORBIDDEN" });
      return;
    }
    const svc = getService(res);
    if (!svc) return;
    const token = extractBearer(req);
    const audience = parseAudience(req.body?.audience);
    if (!token) {
      res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
      return;
    }
    try {
      const verified = await svc.verifySessionToken(token, audience);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired session.", code: "UNAUTHORIZED" });
        return;
      }
      const result = await svc.changePassword({
        userId: verified.user.id,
        sessionId: verified.payload.sid,
        currentPassword: String(req.body?.currentPassword || ""),
        newPassword: String(req.body?.newPassword || ""),
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/api/auth/google/start", (req: Request, res: Response) => {
    if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_REDIRECT_URI) {
      res.status(503).json({ error: "Google sign-in is not configured.", code: "GOOGLE_OAUTH_NOT_CONFIGURED" });
      return;
    }
    const audience = parseAudience(req.query.audience);
    const state = generateOpaqueToken(24);
    const { codeVerifier, codeChallenge } = createPkcePair();
    const statePayload = JSON.stringify({ state, codeVerifier, audience });
    const parts = [
      `${OAUTH_STATE_COOKIE}=${encodeURIComponent(Buffer.from(statePayload, "utf8").toString("base64url"))}`,
      "Path=/api/auth/google",
      "HttpOnly",
      "SameSite=Lax",
      "Max-Age=600",
    ];
    if (process.env.NODE_ENV === "production") parts.push("Secure");
    res.append("Set-Cookie", parts.join("; "));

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

    let parsedState: { state: string; codeVerifier: string; audience: AuthAudience } | null = null;
    try {
      if (rawCookie) parsedState = JSON.parse(Buffer.from(rawCookie, "base64url").toString("utf8"));
    } catch {
      parsedState = null;
    }

    const returnedState = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const targetBase =
      parsedState?.audience === "admin" && config.ADMIN_ORIGINS
        ? String(config.ADMIN_ORIGINS).split(",").map((s) => s.trim()).find(Boolean) || config.APP_URL
        : config.APP_URL || "https://cowatch.grkone.in";

    if (!parsedState || !code || !returnedState || parsedState.state !== returnedState) {
      res.redirect(302, `${targetBase.replace(/\/$/, "")}/login?auth_error=oauth_state_invalid`);
      return;
    }

    try {
      const result = await svc.completeGoogleLogin({
        code,
        codeVerifier: parsedState.codeVerifier,
        redirectUri: config.GOOGLE_REDIRECT_URI || "",
        audience: parsedState.audience,
        ipAddress: getClientIp(req) || "unknown",
        userAgent: String(req.headers["user-agent"] || ""),
      });
      setRefreshCookie(res, parsedState.audience, result.refreshToken, Number(config.AUTH_REFRESH_TTL_SEC) || 2592000);
      res.redirect(302, `${targetBase.replace(/\/$/, "")}/?auth=ok`);
    } catch (err) {
      const codeParam = err instanceof AuthServiceError ? err.code : "oauth_failed";
      res.redirect(302, `${targetBase.replace(/\/$/, "")}/login?auth_error=${encodeURIComponent(codeParam)}`);
    }
  });

  return router;
}
