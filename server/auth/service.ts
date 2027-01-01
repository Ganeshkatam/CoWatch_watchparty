import crypto from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isAllowedEmailDomain, normalizeEmail } from "../utils/emailDomain.ts";
import {
  buildOtpauthUri,
  checkPasswordPolicy,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateRecoveryCodes,
  generateTotpSecret,
  hashPassword,
  hashRecoveryCode,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
  type AuthAudience,
} from "./crypto.ts";
import type {
  AppAuthAuthenticator,
  AppAuthSession,
  AppAuthUser,
  AuthRepository,
} from "./repository.ts";

export interface AuthServiceConfig {
  sessionIdleSec: number;
  sessionAbsSec: number;
  adminSessionIdleSec: number;
  adminSessionAbsSec: number;
  totpEncryptionKey: string;
  rpId: string;
  rpName: string;
  rpOrigins: string[];
  appUrl: string;
  adminUrl?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
}

export interface AuthEmailEvent {
  type: "verify_email" | "reset_password" | "security_alert" | "duplicate_signup";
  userId?: string;
  email: string;
  actionUrl?: string;
  eventTitle?: string;
  message?: string;
  ipAddress?: string;
  userAgent?: string;
  audience: AuthAudience;
}

export type AuthServiceRepo = Pick<
  AuthRepository,
  | "findUserById"
  | "findUserByEmail"
  | "findCredential"
  | "findIdentity"
  | "findActiveAdminRole"
  | "createUserWithIdentity"
  | "upsertIdentity"
  | "upsertPasswordCredential"
  | "markEmailVerified"
  | "touchLastSignIn"
  | "resetPasswordAndRevokeSessions"
  | "createSession"
  | "findSessionByTokenHash"
  | "listActiveSessionsForUser"
  | "touchSessionIdleExpiry"
  | "rotateSession"
  | "revokeSessionByHash"
  | "revokeSessionById"
  | "revokeAllSessionsForUser"
  | "createChallenge"
  | "consumeChallenge"
  | "listAuthenticatorsForUser"
  | "findAuthenticatorByCredentialId"
  | "createOrReplacePendingTotp"
  | "confirmTotpAndReplaceRecoveryCodes"
  | "updateTotpLastUsedStep"
  | "createWebAuthnAuthenticator"
  | "updateWebAuthnCounter"
  | "revokeAuthenticator"
  | "replaceRecoveryCodes"
  | "consumeRecoveryCode"
  | "countActiveRecoveryCodes"
  | "recordAuthEvent"
>;

export interface AuthServiceDeps {
  repo: AuthServiceRepo;
  config: AuthServiceConfig;
  sendAuthEmail?: (event: AuthEmailEvent) => Promise<void>;
  exchangeGoogleCode?: (input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }) => Promise<{ sub: string; email: string; emailVerified: boolean; name?: string; picture?: string }>;
}

export interface PublicAuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  metadata: Record<string, unknown>;
  lastSignInAt: string | null;
  createdAt: string;
}

export interface IssuedSession {
  sessionToken: string;
  csrfToken: string;
  session: AppAuthSession;
  user: PublicAuthUser;
  mfaPending: boolean;
  mfaEnrolled: boolean;
  adminRole?: string | null;
}

export class AuthServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function toPublicUser(user: AppAuthUser): PublicAuthUser {
  return {
    id: user.id,
    email: user.email,
    emailVerified: Boolean(user.email_verified_at),
    metadata: user.raw_user_meta_data || {},
    lastSignInAt: user.last_sign_in_at,
    createdAt: user.created_at,
  };
}

const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_PASSWORD_TTL_MS = 60 * 60 * 1000;
const WEBAUTHN_CHALLENGE_TTL_MS = 5 * 60 * 1000;

function buildActionUrl(baseUrl: string, path: string, token: string): string {
  const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  url.searchParams.set("token", token);
  return url.toString();
}

export const MINIMUM_SIGNUP_AGE = 18;

/**
 * Validates a YYYY-MM-DD date of birth for 18+ signup eligibility and returns
 * the normalized string for storage strictly inside non-exposed app_auth.users.
 * Uses calendar-date math in UTC so server timezone never shifts the boundary.
 * Never expose DOB in public profiles, session responses, metadata, or logs.
 */
export function assertMinimumSignupAge(dateOfBirth: string | null | undefined, referenceDate: Date = new Date()): string {
  if (!dateOfBirth || typeof dateOfBirth !== "string") {
    throw new AuthServiceError(400, "INVALID_DATE_OF_BIRTH", "Please enter your date of birth.");
  }
  const trimmed = dateOfBirth.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new AuthServiceError(400, "INVALID_DATE_OF_BIRTH", "Invalid date of birth format. Please use YYYY-MM-DD.");
  }
  const [birthYear, birthMonth, birthDay] = trimmed.split("-").map(Number);
  if (birthMonth < 1 || birthMonth > 12 || birthYear < 1900) {
    throw new AuthServiceError(400, "INVALID_DATE_OF_BIRTH", "Please enter a valid date of birth.");
  }
  const calendarCheck = new Date(Date.UTC(birthYear, birthMonth - 1, birthDay));
  if (
    calendarCheck.getUTCFullYear() !== birthYear ||
    calendarCheck.getUTCMonth() !== birthMonth - 1 ||
    calendarCheck.getUTCDate() !== birthDay
  ) {
    throw new AuthServiceError(400, "INVALID_DATE_OF_BIRTH", "Invalid calendar date.");
  }

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth() + 1;
  const refDay = referenceDate.getUTCDate();

  if (
    birthYear > refYear ||
    (birthYear === refYear && birthMonth > refMonth) ||
    (birthYear === refYear && birthMonth === refMonth && birthDay > refDay)
  ) {
    throw new AuthServiceError(400, "INVALID_DATE_OF_BIRTH", "Date of birth cannot be in the future.");
  }

  let age = refYear - birthYear;
  const hasHadBirthdayThisYear = refMonth > birthMonth || (refMonth === birthMonth && refDay >= birthDay);
  if (!hasHadBirthdayThisYear) {
    age -= 1;
  }
  if (age < MINIMUM_SIGNUP_AGE) {
    throw new AuthServiceError(
      400,
      "AGE_REQUIREMENT_NOT_MET",
      `You must be at least ${MINIMUM_SIGNUP_AGE} years of age to create an account.`,
    );
  }
  return trimmed;
}

export function createAuthService(deps: AuthServiceDeps) {
  const { repo, config } = deps;
  const sendAuthEmail = deps.sendAuthEmail ?? (async () => undefined);

  const getExpiries = (audience: AuthAudience, mfaPending = false) => {
    const now = Date.now();
    if (mfaPending) {
      // Short-lived pending MFA challenge session (10 min max)
      const exp = new Date(now + 10 * 60 * 1000);
      return { idleExpiresAt: exp, absExpiresAt: exp };
    }
    const idleSec = audience === "admin" ? config.adminSessionIdleSec : config.sessionIdleSec;
    const absSec = audience === "admin" ? config.adminSessionAbsSec : config.sessionAbsSec;
    return {
      idleExpiresAt: new Date(now + idleSec * 1000),
      absExpiresAt: new Date(now + absSec * 1000),
    };
  };

  const resolveBaseUrl = (audience: AuthAudience): string =>
    audience === "admin" && config.adminUrl ? config.adminUrl : config.appUrl;

  const logEvent = async (
    eventType: string,
    opts: {
      userId?: string | null;
      sessionId?: string | null;
      audience?: AuthAudience | null;
      ipAddress?: string | null;
      userAgent?: string | null;
      metadata?: Record<string, unknown>;
    },
  ) => {
    try {
      await repo.recordAuthEvent({
        eventType,
        userId: opts.userId ?? null,
        sessionId: opts.sessionId ?? null,
        audience: opts.audience ?? null,
        ipAddress: opts.ipAddress ?? null,
        userAgent: opts.userAgent ?? null,
        metadata: opts.metadata,
      });
    } catch {
      // Never break auth flow on non-critical event logging failure? Log silently to stderr.
    }
  };

  const issueNewSession = async (input: {
    user: AppAuthUser;
    audience: AuthAudience;
    mfaPending: boolean;
    mfaVerifiedAt?: Date | null;
    adminRole?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<IssuedSession> => {
    const sessionToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const { idleExpiresAt, absExpiresAt } = getExpiries(input.audience, input.mfaPending);
    const session = await repo.createSession({
      userId: input.user.id,
      audience: input.audience,
      tokenHash: sha256Hex(sessionToken),
      csrfTokenHash: sha256Hex(csrfToken),
      mfaPending: input.mfaPending,
      mfaVerifiedAt: input.mfaVerifiedAt ?? null,
      idleExpiresAt,
      absExpiresAt,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    const auths = await repo.listAuthenticatorsForUser(input.user.id);
    const mfaEnrolled = auths.some((a) => Boolean(a.verified_at));
    return {
      sessionToken,
      csrfToken,
      session,
      user: toPublicUser(input.user),
      mfaPending: input.mfaPending,
      mfaEnrolled,
      adminRole: input.adminRole,
    };
  };

  const rotateToVerifiedSession = async (input: {
    current: AppAuthSession;
    user: AppAuthUser;
    audience: AuthAudience;
    reason: string;
    mfaVerifiedAt: Date | null;
    adminRole?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<IssuedSession> => {
    const sessionToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const { idleExpiresAt, absExpiresAt } = getExpiries(input.audience, false);
    const next = await repo.rotateSession({
      oldSessionId: input.current.id,
      userId: input.user.id,
      audience: input.audience,
      newTokenHash: sha256Hex(sessionToken),
      newCsrfTokenHash: sha256Hex(csrfToken),
      mfaPending: false,
      mfaVerifiedAt: input.mfaVerifiedAt,
      idleExpiresAt,
      absExpiresAt,
      reason: input.reason,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    }).catch((err: unknown) => {
      if (err instanceof Error && err.message === "SESSION_ALREADY_ROTATED") {
        throw new AuthServiceError(401, "SESSION_ALREADY_ROTATED", "Session has already been used or revoked.");
      }
      throw err;
    });
    const auths = await repo.listAuthenticatorsForUser(input.user.id);
    return {
      sessionToken,
      csrfToken,
      session: next,
      user: toPublicUser(input.user),
      mfaPending: false,
      mfaEnrolled: auths.some((a) => Boolean(a.verified_at)),
      adminRole: input.adminRole,
    };
  };

  const defaultExchangeGoogleCode: NonNullable<AuthServiceDeps["exchangeGoogleCode"]> = async ({
    code,
    codeVerifier,
    redirectUri,
  }) => {
    if (!config.googleClientId || !config.googleClientSecret) {
      throw new AuthServiceError(503, "GOOGLE_OAUTH_NOT_CONFIGURED", "Google sign-in is not configured.");
    }
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!tokenRes.ok) {
      throw new AuthServiceError(401, "GOOGLE_TOKEN_EXCHANGE_FAILED", "Google sign-in could not be completed.");
    }
    const tokenBody = (await tokenRes.json()) as { id_token?: string };
    if (!tokenBody.id_token) {
      throw new AuthServiceError(401, "GOOGLE_ID_TOKEN_MISSING", "Missing Google ID token.");
    }
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokenBody.id_token)}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!infoRes.ok) {
      throw new AuthServiceError(401, "GOOGLE_ID_TOKEN_INVALID", "Invalid Google ID token.");
    }
    const info = (await infoRes.json()) as Record<string, string>;
    const validIssuers = new Set(["accounts.google.com", "https://accounts.google.com"]);
    if (info.aud !== config.googleClientId || !validIssuers.has(info.iss) || !info.sub || !info.email) {
      throw new AuthServiceError(401, "GOOGLE_ID_TOKEN_INVALID", "Google identity verification failed.");
    }
    return {
      sub: info.sub,
      email: normalizeEmail(info.email),
      emailVerified: info.email_verified === "true",
      name: info.name,
      picture: info.picture,
    };
  };

  const assertPassword = (password: string, email?: string) => {
    const res = checkPasswordPolicy(password, email);
    if (!res.ok) throw new AuthServiceError(400, "WEAK_PASSWORD", res.reason);
  };

  const verifyUserMfaFactor = async (
    userId: string,
    input: { kind: "totp" | "recovery_code"; code: string },
  ): Promise<{ method: "totp" | "recovery_code" }> => {
    if (input.kind === "recovery_code") {
      const consumed = await repo.consumeRecoveryCode(userId, hashRecoveryCode(input.code));
      if (!consumed) {
        throw new AuthServiceError(401, "INVALID_RECOVERY_CODE", "Invalid or already used recovery code.");
      }
      return { method: "recovery_code" };
    }

    if (!config.totpEncryptionKey) {
      throw new AuthServiceError(503, "MFA_NOT_CONFIGURED", "TOTP encryption key is not configured.");
    }
    const auths = await repo.listAuthenticatorsForUser(userId);
    const totp = auths.find((a) => a.kind === "totp" && a.verified_at && !a.revoked_at);
    if (!totp || !totp.secret_ciphertext || !totp.secret_iv || !totp.secret_auth_tag) {
      throw new AuthServiceError(400, "TOTP_NOT_ENROLLED", "No verified authenticator app is configured.");
    }
    const secret = decryptSecret(totp.secret_ciphertext, totp.secret_iv, totp.secret_auth_tag, config.totpEncryptionKey);
    const check = verifyTotpCode(secret, input.code, { lastUsedStep: totp.last_used_step });
    if (!check.valid || check.matchedStep === null) {
      throw new AuthServiceError(401, "INVALID_MFA_CODE", "Invalid or already used verification code.");
    }
    const updated = await repo.updateTotpLastUsedStep(totp.id, check.matchedStep);
    if (!updated) {
      throw new AuthServiceError(401, "MFA_CODE_REPLAY", "This verification code has already been used.");
    }
    return { method: "totp" };
  };

  return {
    async register(input: {
      email: string;
      password: string;
      dateOfBirth?: string | null;
      displayName?: string;
      username?: string;
      termsAgreed?: boolean;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<{ status: "verification_sent" }> {
      // Enforce 18+ eligibility server-side and store DOB strictly in non-exposed app_auth.users.
      const validatedDob = assertMinimumSignupAge(input.dateOfBirth);
      const email = normalizeEmail(input.email || "");
      if (!email || !isAllowedEmailDomain(email)) {
        throw new AuthServiceError(400, "UNSUPPORTED_EMAIL_DOMAIN", "Email provider is not supported.");
      }
      assertPassword(input.password, email);

      const existing = await repo.findUserByEmail(email);
      if (existing) {
        sendAuthEmail({
          type: "duplicate_signup",
          userId: existing.id,
          email,
          audience: "customer",
          ipAddress: input.ipAddress ?? undefined,
          userAgent: input.userAgent ?? undefined,
        }).catch(() => undefined);
        await logEvent("register_duplicate", { userId: existing.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
        return { status: "verification_sent" };
      }

      const { hash, algo, paramsVersion } = await hashPassword(input.password);
      const user = await repo.createUserWithIdentity({
        email,
        passwordHash: hash,
        passwordAlgo: algo,
        paramsVersion,
        emailVerified: false,
        metadata: {
          ...(input.displayName ? { display_name: input.displayName.trim().slice(0, 80) } : {}),
          ...(input.username ? { username: input.username.trim().slice(0, 40) } : {}),
          terms_agreed: Boolean(input.termsAgreed),
          terms_agreed_at: new Date().toISOString(),
        },
        dateOfBirth: validatedDob,
        provider: "email",
        providerUserId: email,
      });

      const rawToken = generateOpaqueToken(32);
      await repo.createChallenge({
        userId: user.id,
        purpose: "verify_email",
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + VERIFY_EMAIL_TTL_MS),
      });

      await sendAuthEmail({
        type: "verify_email",
        userId: user.id,
        email: user.email,
        actionUrl: buildActionUrl(config.appUrl, "/verify-email", rawToken),
        audience: "customer",
      });
      await logEvent("register_created", { userId: user.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
      return { status: "verification_sent" };
    },

    async verifyEmail(rawToken: string): Promise<{ verified: true; user: PublicAuthUser }> {
      if (!rawToken || rawToken.length < 16) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired verification link.");
      }
      const consumed = await repo.consumeChallenge("verify_email", sha256Hex(rawToken));
      if (!consumed || !consumed.user_id) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired verification link.");
      }
      await repo.markEmailVerified(consumed.user_id);
      const user = await repo.findUserById(consumed.user_id);
      if (!user) throw new AuthServiceError(404, "USER_NOT_FOUND", "Account not found.");
      await logEvent("email_verified", { userId: user.id, audience: "customer" });
      return { verified: true, user: toPublicUser(user) };
    },

    async resendVerification(emailRaw: string): Promise<{ sent: true }> {
      const email = normalizeEmail(emailRaw || "");
      if (!email || !isAllowedEmailDomain(email)) return { sent: true };
      const user = await repo.findUserByEmail(email);
      if (!user || user.email_verified_at || user.disabled_at) return { sent: true };
      const rawToken = generateOpaqueToken(32);
      await repo.createChallenge({
        userId: user.id,
        purpose: "verify_email",
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + VERIFY_EMAIL_TTL_MS),
      });
      await sendAuthEmail({
        type: "verify_email",
        userId: user.id,
        email: user.email,
        actionUrl: buildActionUrl(config.appUrl, "/verify-email", rawToken),
        audience: "customer",
      });
      return { sent: true };
    },

    async loginCustomer(input: {
      email: string;
      password: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<IssuedSession> {
      const email = normalizeEmail(input.email || "");
      const user = email ? await repo.findUserByEmail(email) : null;
      const cred = user ? await repo.findCredential(user.id) : null;
      if (!user || !cred) {
        await logEvent("login_failed", { userId: user?.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      const check = await verifyPassword(input.password, cred.password_hash, cred.password_algo, cred.params_version);
      if (!check.valid) {
        await logEvent("login_failed", { userId: user.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      if (user.disabled_at) {
        await logEvent("login_blocked_disabled", { userId: user.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
        throw new AuthServiceError(403, "ACCOUNT_DISABLED", "This account has been suspended.");
      }
      if (!user.email_verified_at) {
        throw new AuthServiceError(403, "EMAIL_NOT_VERIFIED", "Please verify your email address before signing in.");
      }
      if (check.needsRehash) {
        const next = await hashPassword(input.password);
        await repo.upsertPasswordCredential(user.id, next.hash, next.algo, next.paramsVersion);
        await logEvent("credential_upgraded_argon2id", { userId: user.id, audience: "customer", metadata: { from: cred.password_algo } });
      }
      await repo.touchLastSignIn(user.id);
      const auths = await repo.listAuthenticatorsForUser(user.id);
      const hasVerifiedMfa = auths.some((a) => Boolean(a.verified_at && !a.revoked_at));
      const issued = await issueNewSession({
        user,
        audience: "customer",
        mfaPending: hasVerifiedMfa,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      await logEvent("login_success", { userId: user.id, sessionId: issued.session.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
      return issued;
    },

    /**
     * Admin Step 1: Validates credentials + active public.admin_members row.
     * ALWAYS returns a short-lived `mfa_pending: true` session — full admin access
     * is granted ONLY after MFA verification completes (mandatory MFA).
     */
    async loginAdminStep1(input: {
      email: string;
      password: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<IssuedSession> {
      const email = normalizeEmail(input.email || "");
      const user = email ? await repo.findUserByEmail(email) : null;
      const cred = user ? await repo.findCredential(user.id) : null;
      if (!user || !cred) {
        await logEvent("admin_login_failed", { userId: user?.id, audience: "admin", ipAddress: input.ipAddress, userAgent: input.userAgent });
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      const check = await verifyPassword(input.password, cred.password_hash, cred.password_algo, cred.params_version);
      if (!check.valid) {
        await logEvent("admin_login_failed", { userId: user.id, audience: "admin", ipAddress: input.ipAddress, userAgent: input.userAgent });
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      if (user.disabled_at) {
        throw new AuthServiceError(403, "ACCOUNT_DISABLED", "This account has been suspended.");
      }
      if (!user.email_verified_at) {
        throw new AuthServiceError(403, "EMAIL_NOT_VERIFIED", "Verified email is required for admin access.");
      }
      const adminRole = await repo.findActiveAdminRole(user.id);
      if (!adminRole) {
        await logEvent("admin_login_denied_not_member", { userId: user.id, audience: "admin", ipAddress: input.ipAddress, userAgent: input.userAgent });
        throw new AuthServiceError(403, "ADMIN_ACCESS_DENIED", "Admin access is not enabled for this account.");
      }
      if (check.needsRehash) {
        const next = await hashPassword(input.password);
        await repo.upsertPasswordCredential(user.id, next.hash, next.algo, next.paramsVersion);
      }
      await repo.touchLastSignIn(user.id);
      const issued = await issueNewSession({
        user,
        audience: "admin",
        mfaPending: true,
        adminRole,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      await logEvent("admin_mfa_pending", {
        userId: user.id,
        sessionId: issued.session.id,
        audience: "admin",
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        metadata: { mfaEnrolled: issued.mfaEnrolled },
      });
      return issued;
    },

    async completeAdminMfa(input: {
      pendingSession: AppAuthSession;
      user: AppAuthUser;
      method: "totp" | "recovery_code";
      code: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<IssuedSession> {
      if (input.pendingSession.audience !== "admin") {
        throw new AuthServiceError(403, "INVALID_AUDIENCE", "Admin session required.");
      }
      const adminRole = await repo.findActiveAdminRole(input.user.id);
      if (!adminRole) {
        await repo.revokeSessionByHash(input.pendingSession.token_hash, "admin_revoked");
        throw new AuthServiceError(403, "ADMIN_ACCESS_DENIED", "Admin access is not enabled for this account.");
      }
      const verified = await verifyUserMfaFactor(input.user.id, { kind: input.method, code: input.code });
      const issued = await rotateToVerifiedSession({
        current: input.pendingSession,
        user: input.user,
        audience: "admin",
        reason: "mfa_completed",
        mfaVerifiedAt: new Date(),
        adminRole,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      await logEvent("admin_mfa_verified", {
        userId: input.user.id,
        sessionId: issued.session.id,
        audience: "admin",
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        metadata: { method: verified.method },
      });
      return issued;
    },

    async completeCustomerMfa(input: {
      pendingSession: AppAuthSession;
      user: AppAuthUser;
      method: "totp" | "recovery_code";
      code: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<IssuedSession> {
      if (input.pendingSession.audience !== "customer") {
        throw new AuthServiceError(403, "INVALID_AUDIENCE", "Customer session required.");
      }
      if (!input.pendingSession.mfa_pending || input.pendingSession.revoked_at) {
        throw new AuthServiceError(400, "MFA_NOT_PENDING", "This session does not require MFA verification.");
      }
      const verified = await verifyUserMfaFactor(input.user.id, { kind: input.method, code: input.code });
      const issued = await rotateToVerifiedSession({
        current: input.pendingSession,
        user: input.user,
        audience: "customer",
        reason: "mfa_completed",
        mfaVerifiedAt: new Date(),
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      await logEvent("customer_mfa_verified", {
        userId: input.user.id,
        sessionId: issued.session.id,
        audience: "customer",
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        metadata: { method: verified.method },
      });
      return issued;
    },

    async validateSession(
      rawToken: string,
      audience: AuthAudience,
      options?: { allowMfaPending?: boolean; requireAdminMembership?: boolean },
    ): Promise<{ session: AppAuthSession; user: AppAuthUser; adminRole: string | null } | null> {
      if (!rawToken) return null;
      const session = await repo.findSessionByTokenHash(sha256Hex(rawToken), audience);
      if (!session || session.revoked_at) return null;
      const now = Date.now();
      if (new Date(session.idle_expires_at).getTime() <= now || new Date(session.abs_expires_at).getTime() <= now) {
        return null;
      }
      if (session.mfa_pending && !options?.allowMfaPending) return null;
      if (audience === "admin" && !options?.allowMfaPending && !session.mfa_verified_at) return null;

      const user = await repo.findUserById(session.user_id);
      if (!user || user.disabled_at) return null;

      let adminRole: string | null = null;
      if (audience === "admin" || options?.requireAdminMembership) {
        adminRole = await repo.findActiveAdminRole(user.id);
        if (!adminRole) return null;
      }

      const idleSec = audience === "admin" ? config.adminSessionIdleSec : config.sessionIdleSec;
      const nextIdle = new Date(Math.min(new Date(session.abs_expires_at).getTime(), now + idleSec * 1000));
      if (!session.mfa_pending && nextIdle.getTime() - new Date(session.idle_expires_at).getTime() > 60_000) {
        repo.touchSessionIdleExpiry(session.id, nextIdle).catch(() => undefined);
      }

      return { session, user, adminRole };
    },

    async listSessions(userId: string, currentSessionId: string) {
      const sessions = await repo.listActiveSessionsForUser(userId);
      return sessions.map((s) => ({
        id: s.id,
        audience: s.audience,
        ipAddress: s.ip_address,
        userAgent: s.user_agent,
        lastSeenAt: s.last_seen_at,
        createdAt: s.created_at,
        idleExpiresAt: s.idle_expires_at,
        current: s.id === currentSessionId,
      }));
    },

    async revokeSession(userId: string, sessionId: string): Promise<boolean> {
      const revoked = await repo.revokeSessionById(sessionId, userId, "revoked_by_user");
      if (revoked) await logEvent("session_revoked", { userId, sessionId });
      return revoked;
    },

    async logout(rawToken: string | null, audience: AuthAudience): Promise<void> {
      if (!rawToken) return;
      const hash = sha256Hex(rawToken);
      const existing = await repo.findSessionByTokenHash(hash, audience);
      await repo.revokeSessionByHash(hash, "logout");
      if (existing) await logEvent("logout", { userId: existing.user_id, sessionId: existing.id, audience });
    },

    async logoutAll(userId: string, audience: AuthAudience): Promise<void> {
      await repo.revokeAllSessionsForUser(userId, "logout_all");
      await logEvent("logout_all", { userId, audience });
    },

    async forgotPassword(emailRaw: string, audience: AuthAudience = "customer"): Promise<{ sent: true }> {
      const email = normalizeEmail(emailRaw || "");
      if (!email || !isAllowedEmailDomain(email)) return { sent: true };
      const user = await repo.findUserByEmail(email);
      if (!user || user.disabled_at) return { sent: true };
      const rawToken = generateOpaqueToken(32);
      await repo.createChallenge({
        userId: user.id,
        purpose: "reset_password",
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + RESET_PASSWORD_TTL_MS),
      });
      await sendAuthEmail({
        type: "reset_password",
        userId: user.id,
        email: user.email,
        actionUrl: buildActionUrl(resolveBaseUrl(audience), "/reset-password", rawToken),
        audience,
      });
      await logEvent("password_reset_requested", { userId: user.id, audience });
      return { sent: true };
    },

    async resetPassword(rawToken: string, newPassword: string): Promise<{ reset: true }> {
      if (!rawToken || rawToken.length < 16) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired password reset link.");
      }
      const consumed = await repo.consumeChallenge("reset_password", sha256Hex(rawToken));
      if (!consumed || !consumed.user_id) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired password reset link.");
      }
      const user = await repo.findUserById(consumed.user_id);
      if (!user) throw new AuthServiceError(404, "USER_NOT_FOUND", "Account not found.");
      assertPassword(newPassword, user.email);
      const { hash, paramsVersion } = await hashPassword(newPassword);
      await repo.resetPasswordAndRevokeSessions(user.id, hash, paramsVersion);
      await logEvent("password_reset_completed", { userId: user.id });
      sendAuthEmail({
        type: "security_alert",
        userId: user.id,
        email: user.email,
        eventTitle: "Password Changed",
        message: "Your CoWatch password was reset and all existing sessions have been signed out.",
        actionUrl: `${config.appUrl.replace(/\/$/, "")}/login`,
        audience: "customer",
      }).catch(() => undefined);
      return { reset: true };
    },

    async changePassword(input: {
      user: AppAuthUser;
      session: AppAuthSession;
      currentPassword: string;
      newPassword: string;
    }): Promise<{ changed: true }> {
      assertPassword(input.newPassword, input.user.email);
      const cred = await repo.findCredential(input.user.id);
      if (!cred) {
        throw new AuthServiceError(400, "NO_PASSWORD_SET", "Use password reset to set a password for this account.");
      }
      const check = await verifyPassword(input.currentPassword, cred.password_hash, cred.password_algo, cred.params_version);
      if (!check.valid) {
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Current password is incorrect.");
      }
      const next = await hashPassword(input.newPassword);
      await repo.upsertPasswordCredential(input.user.id, next.hash, next.algo, next.paramsVersion);
      await repo.revokeAllSessionsForUser(input.user.id, "password_changed", input.session.id);
      await logEvent("password_changed", { userId: input.user.id, sessionId: input.session.id, audience: input.session.audience });
      sendAuthEmail({
        type: "security_alert",
        userId: input.user.id,
        email: input.user.email,
        eventTitle: "Password Changed",
        message: "Your CoWatch password was updated and all other active sessions were signed out.",
        audience: input.session.audience,
      }).catch(() => undefined);
      return { changed: true };
    },

    // ── TOTP Enrollment & Verification (AES-256-GCM Encrypted) ──────────────
    async hasVerifiedAuthenticator(userId: string): Promise<boolean> {
      const auths = await repo.listAuthenticatorsForUser(userId);
      return auths.some((a) => Boolean(a.verified_at && !a.revoked_at));
    },

    async enrollTotp(user: AppAuthUser, deviceName = "Authenticator App", session?: AppAuthSession) {
      if (!config.totpEncryptionKey) {
        throw new AuthServiceError(503, "MFA_NOT_CONFIGURED", "TOTP encryption key is not configured.");
      }
      if (session?.mfa_pending) {
        const existingAuths = await repo.listAuthenticatorsForUser(user.id);
        if (existingAuths.some((a) => Boolean(a.verified_at && !a.revoked_at))) {
          throw new AuthServiceError(
            403,
            "MFA_ALREADY_ENROLLED",
            "MFA is already enrolled for this account. Verify using your existing authenticator.",
          );
        }
      }
      const secret = generateTotpSecret();
      const enc = encryptSecret(secret, config.totpEncryptionKey);
      const auth = await repo.createOrReplacePendingTotp({
        userId: user.id,
        deviceName,
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
        keyVersion: 1,
      });
      await logEvent("mfa_totp_enroll_started", { userId: user.id });
      const issuer = session?.audience === "admin" ? "CoWatch Admin" : config.rpName;
      return {
        authenticatorId: auth.id,
        secret,
        otpauthUri: buildOtpauthUri(secret, user.email, issuer),
      };
    },

    async confirmTotpEnrollment(input: {
      user: AppAuthUser;
      session: AppAuthSession;
      code: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<{ verified: true; recoveryCodes: string[]; rotated?: IssuedSession }> {
      if (!config.totpEncryptionKey) {
        throw new AuthServiceError(503, "MFA_NOT_CONFIGURED", "TOTP encryption key is not configured.");
      }
      const auths = await repo.listAuthenticatorsForUser(input.user.id);
      if (input.session.mfa_pending && auths.some((a) => Boolean(a.verified_at && !a.revoked_at))) {
        throw new AuthServiceError(
          403,
          "MFA_ALREADY_ENROLLED",
          "MFA is already enrolled for this account. Verify using your existing authenticator.",
        );
      }
      const pending = auths.find((a) => a.kind === "totp" && !a.verified_at && !a.revoked_at);
      if (!pending || !pending.secret_ciphertext || !pending.secret_iv || !pending.secret_auth_tag) {
        throw new AuthServiceError(400, "TOTP_NO_PENDING", "No pending TOTP enrollment found.");
      }
      const secret = decryptSecret(pending.secret_ciphertext, pending.secret_iv, pending.secret_auth_tag, config.totpEncryptionKey);
      const check = verifyTotpCode(secret, input.code, { lastUsedStep: pending.last_used_step });
      if (!check.valid || check.matchedStep === null) {
        throw new AuthServiceError(401, "INVALID_MFA_CODE", "Invalid verification code.");
      }
      const recoveryCodes = generateRecoveryCodes(10);
      await repo.confirmTotpAndReplaceRecoveryCodes({
        authenticatorId: pending.id,
        userId: input.user.id,
        matchedStep: check.matchedStep,
        batchId: crypto.randomUUID(),
        codeHashes: recoveryCodes.map(hashRecoveryCode),
      }).catch((err: unknown) => {
        if (err instanceof Error && err.message === "TOTP_PENDING_CONFLICT") {
          throw new AuthServiceError(409, "TOTP_PENDING_CONFLICT", "Pending TOTP enrollment is no longer active.");
        }
        throw err;
      });
      await logEvent("mfa_totp_enrolled", { userId: input.user.id, sessionId: input.session.id, audience: input.session.audience });

      let rotated: IssuedSession | undefined;
      if (input.session.mfa_pending && input.session.audience === "admin") {
        const adminRole = await repo.findActiveAdminRole(input.user.id);
        if (adminRole) {
          rotated = await rotateToVerifiedSession({
            current: input.session,
            user: input.user,
            audience: "admin",
            reason: "mfa_enrolled_and_verified",
            mfaVerifiedAt: new Date(),
            adminRole,
            ipAddress: input.ipAddress,
            userAgent: input.userAgent,
          });
        }
      }
      return { verified: true, recoveryCodes, rotated };
    },

    async regenerateRecoveryCodes(userId: string): Promise<{ recoveryCodes: string[] }> {
      const recoveryCodes = generateRecoveryCodes(10);
      await repo.replaceRecoveryCodes(userId, crypto.randomUUID(), recoveryCodes.map(hashRecoveryCode));
      await logEvent("mfa_recovery_codes_regenerated", { userId });
      return { recoveryCodes };
    },

    async disableAuthenticator(user: AppAuthUser, authenticatorId: string): Promise<{ disabled: true }> {
      const auths = await repo.listAuthenticatorsForUser(user.id);
      const target = auths.find((a) => a.id === authenticatorId);
      if (!target) throw new AuthServiceError(404, "AUTHENTICATOR_NOT_FOUND", "Authenticator not found.");
      const adminRole = await repo.findActiveAdminRole(user.id);
      const remainingVerified = auths.filter((a) => a.id !== authenticatorId && Boolean(a.verified_at));
      if (adminRole && remainingVerified.length === 0) {
        throw new AuthServiceError(409, "ADMIN_MFA_REQUIRED", "Administrators must keep at least one active MFA authenticator.");
      }
      await repo.revokeAuthenticator(authenticatorId, user.id);
      await logEvent("mfa_authenticator_disabled", { userId: user.id, metadata: { kind: target.kind } });
      return { disabled: true };
    },

    // ── WebAuthn Passkeys ───────────────────────────────────────────────────
    async createPasskeyRegistrationOptions(user: AppAuthUser, session?: AppAuthSession) {
      const existing = await repo.listAuthenticatorsForUser(user.id);
      if (session?.mfa_pending && existing.some((a) => Boolean(a.verified_at && !a.revoked_at))) {
        throw new AuthServiceError(
          403,
          "MFA_ALREADY_ENROLLED",
          "MFA is already enrolled for this account. Verify using your existing authenticator.",
        );
      }
      const passkeys = existing.filter((a) => a.kind === "webauthn" && a.credential_id);
      const options = await generateRegistrationOptions({
        rpName: config.rpName,
        rpID: config.rpId,
        userID: new Uint8Array(Buffer.from(user.id, "utf8")),
        userName: user.email,
        userDisplayName: String(user.raw_user_meta_data?.display_name || user.email),
        excludeCredentials: passkeys.map((pk) => ({
          id: pk.credential_id!,
          transports: pk.transports as never,
        })),
        authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
      });
      await repo.createChallenge({
        userId: user.id,
        purpose: "webauthn_register",
        tokenHash: sha256Hex(options.challenge),
        challengeData: { challenge: options.challenge },
        expiresAt: new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS),
      });
      return options;
    },

    async verifyPasskeyRegistration(input: {
      user: AppAuthUser;
      session: AppAuthSession;
      expectedChallenge: string;
      response: RegistrationResponseJSON;
      deviceName?: string;
    }): Promise<{ verified: true; authenticatorId: string; rotated?: IssuedSession }> {
      if (input.session.mfa_pending) {
        const existingAuths = await repo.listAuthenticatorsForUser(input.user.id);
        if (existingAuths.some((a) => Boolean(a.verified_at && !a.revoked_at))) {
          throw new AuthServiceError(
            403,
            "MFA_ALREADY_ENROLLED",
            "MFA is already enrolled for this account. Verify using your existing authenticator.",
          );
        }
      }
      const consumed = await repo.consumeChallenge("webauthn_register", sha256Hex(input.expectedChallenge));
      if (!consumed || consumed.user_id !== input.user.id) {
        throw new AuthServiceError(400, "INVALID_CHALLENGE", "Registration challenge expired or invalid.");
      }
      const verification = await verifyRegistrationResponse({
        response: input.response,
        expectedChallenge: String(consumed.challenge_data?.challenge || ""),
        expectedOrigin: config.rpOrigins,
        expectedRPID: config.rpId,
      });
      if (!verification.verified || !verification.registrationInfo) {
        throw new AuthServiceError(400, "PASSKEY_VERIFY_FAILED", "Passkey registration failed verification.");
      }
      const { credential } = verification.registrationInfo;
      const saved = await repo.createWebAuthnAuthenticator({
        userId: input.user.id,
        deviceName: input.deviceName || "Passkey",
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey),
        signCount: credential.counter,
        transports: credential.transports || [],
      });
      await logEvent("mfa_passkey_registered", { userId: input.user.id, sessionId: input.session.id });

      let rotated: IssuedSession | undefined;
      if (input.session.mfa_pending && input.session.audience === "admin") {
        const adminRole = await repo.findActiveAdminRole(input.user.id);
        if (adminRole) {
          rotated = await rotateToVerifiedSession({
            current: input.session,
            user: input.user,
            audience: "admin",
            reason: "passkey_enrolled_and_verified",
            mfaVerifiedAt: new Date(),
            adminRole,
          });
        }
      }
      return { verified: true, authenticatorId: saved.id, rotated };
    },

    async createPasskeyAuthenticationOptions(userId?: string | null) {
      let allowCredentials: Array<{ id: string; transports?: any }> | undefined;
      if (userId) {
        const auths = await repo.listAuthenticatorsForUser(userId);
        const pks = auths.filter((a) => a.kind === "webauthn" && a.credential_id);
        if (pks.length > 0) {
          allowCredentials = pks.map((p) => ({ id: p.credential_id!, transports: p.transports as never }));
        }
      }
      const options = await generateAuthenticationOptions({
        rpID: config.rpId,
        userVerification: "preferred",
        allowCredentials,
      });
      await repo.createChallenge({
        userId: userId ?? null,
        purpose: "webauthn_auth",
        tokenHash: sha256Hex(options.challenge),
        challengeData: { challenge: options.challenge },
        expiresAt: new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS),
      });
      return options;
    },

    async verifyPasskeyAuthentication(input: {
      expectedChallenge: string;
      response: AuthenticationResponseJSON;
      audience: AuthAudience;
      pendingSession?: AppAuthSession | null;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<IssuedSession> {
      const consumed = await repo.consumeChallenge("webauthn_auth", sha256Hex(input.expectedChallenge));
      if (!consumed) {
        throw new AuthServiceError(400, "INVALID_CHALLENGE", "Authentication challenge expired or invalid.");
      }
      const auth: AppAuthAuthenticator | null = await repo.findAuthenticatorByCredentialId(input.response.id);
      if (!auth || !auth.credential_id || !auth.public_key) {
        throw new AuthServiceError(401, "PASSKEY_NOT_FOUND", "Unrecognized passkey.");
      }
      if (consumed.user_id && consumed.user_id !== auth.user_id) {
        throw new AuthServiceError(403, "PASSKEY_USER_MISMATCH", "Passkey does not match this account.");
      }
      const verification = await verifyAuthenticationResponse({
        response: input.response,
        expectedChallenge: String(consumed.challenge_data?.challenge || ""),
        expectedOrigin: config.rpOrigins,
        expectedRPID: config.rpId,
        credential: {
          id: auth.credential_id,
          publicKey: new Uint8Array(auth.public_key),
          counter: Number(auth.sign_count || 0),
          transports: auth.transports as never,
        },
      });
      if (!verification.verified) {
        throw new AuthServiceError(401, "PASSKEY_VERIFY_FAILED", "Passkey verification failed.");
      }
      await repo.updateWebAuthnCounter(auth.id, verification.authenticationInfo.newCounter);

      const user = await repo.findUserById(auth.user_id);
      if (!user || user.disabled_at) {
        throw new AuthServiceError(403, "ACCOUNT_DISABLED", "Account is unavailable.");
      }
      if (!user.email_verified_at) {
        throw new AuthServiceError(403, "EMAIL_NOT_VERIFIED", "Please verify your email address before signing in.");
      }
      if (input.pendingSession) {
        if (
          input.pendingSession.revoked_at ||
          input.pendingSession.user_id !== user.id ||
          input.pendingSession.audience !== input.audience
        ) {
          throw new AuthServiceError(403, "PASSKEY_SESSION_MISMATCH", "Passkey does not match the active session.");
        }
      } else if (input.audience === "admin") {
        throw new AuthServiceError(401, "ADMIN_STEP1_REQUIRED", "Password sign-in is required before admin MFA verification.");
      }

      const adminRole = input.audience === "admin" ? await repo.findActiveAdminRole(user.id) : null;
      if (input.audience === "admin" && !adminRole) {
        throw new AuthServiceError(403, "ADMIN_ACCESS_DENIED", "Admin access is not enabled for this account.");
      }

      const issued = input.pendingSession
        ? await rotateToVerifiedSession({
            current: input.pendingSession,
            user,
            audience: input.audience,
            reason: "passkey_mfa_verified",
            mfaVerifiedAt: new Date(),
            adminRole,
            ipAddress: input.ipAddress,
            userAgent: input.userAgent,
          })
        : await issueNewSession({
            user,
            audience: input.audience,
            mfaPending: false,
            mfaVerifiedAt: new Date(),
            adminRole,
            ipAddress: input.ipAddress,
            userAgent: input.userAgent,
          });
      await logEvent("passkey_login_success", { userId: user.id, sessionId: issued.session.id, audience: input.audience, ipAddress: input.ipAddress, userAgent: input.userAgent });
      return issued;
    },

    async completeGoogleLogin(input: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<IssuedSession> {
      const exchange = deps.exchangeGoogleCode ?? defaultExchangeGoogleCode;
      const profile = await exchange({
        code: input.code,
        codeVerifier: input.codeVerifier,
        redirectUri: input.redirectUri,
      });
      if (!profile.emailVerified) {
        throw new AuthServiceError(403, "GOOGLE_EMAIL_UNVERIFIED", "Google account email must be verified.");
      }
      if (!isAllowedEmailDomain(profile.email)) {
        throw new AuthServiceError(400, "UNSUPPORTED_EMAIL_DOMAIN", "Email provider is not supported.");
      }

      const existingIdentity = await repo.findIdentity("google", profile.sub);
      let user: AppAuthUser | null = existingIdentity ? await repo.findUserById(existingIdentity.user_id) : null;
      if (!user) {
        const byEmail = await repo.findUserByEmail(profile.email);
        if (byEmail) {
          if (!byEmail.email_verified_at) {
            throw new AuthServiceError(409, "EMAIL_NOT_VERIFIED_COLLISION", "Verify your existing email account before linking Google sign-in.");
          }
          user = byEmail;
          await repo.upsertIdentity({ userId: user.id, provider: "google", providerUserId: profile.sub, providerEmail: profile.email });
        } else {
          user = await repo.createUserWithIdentity({
            email: profile.email,
            passwordHash: null,
            passwordAlgo: null,
            emailVerified: true,
            metadata: {
              ...(profile.name ? { full_name: profile.name, display_name: profile.name } : {}),
              ...(profile.picture ? { avatar_url: profile.picture } : {}),
              provider: "google",
            },
            provider: "google",
            providerUserId: profile.sub,
          });
        }
      }
      if (user.disabled_at) {
        throw new AuthServiceError(403, "ACCOUNT_DISABLED", "This account has been suspended.");
      }
      await repo.touchLastSignIn(user.id);
      const auths = await repo.listAuthenticatorsForUser(user.id);
      const hasVerifiedMfa = auths.some((a) => Boolean(a.verified_at && !a.revoked_at));
      const issued = await issueNewSession({
        user,
        audience: "customer",
        mfaPending: hasVerifiedMfa,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      });
      await logEvent("google_login_success", { userId: user.id, sessionId: issued.session.id, audience: "customer", ipAddress: input.ipAddress, userAgent: input.userAgent });
      return issued;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
