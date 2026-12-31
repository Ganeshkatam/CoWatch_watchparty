import crypto from "node:crypto";
import { isAllowedEmailDomain, normalizeEmail } from "../utils/emailDomain.ts";
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  type AuthAudience,
  type VerifiedAccessPayload,
} from "./crypto.ts";
import type { AppAuthUser, AuthRepository } from "./repository.ts";

export interface AuthServiceConfig {
  jwtSecret: string;
  jwtIssuer: string;
  accessTtlSec: number;
  refreshTtlSec: number;
  appUrl: string;
  adminUrl?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
}

export interface AuthEmailEvent {
  type: "verify_email" | "reset_password" | "duplicate_signup";
  email: string;
  token?: string;
  actionUrl?: string;
  ipAddress?: string;
  userAgent?: string;
  audience: AuthAudience;
}

export interface AuthServiceDeps {
  repo: Pick<
    AuthRepository,
    | "findUserById"
    | "findUserByEmail"
    | "findIdentity"
    | "createUserWithIdentity"
    | "upsertIdentity"
    | "updatePassword"
    | "markEmailVerified"
    | "touchLastSignIn"
    | "createSession"
    | "findActiveSessionById"
    | "rotateSession"
    | "revokeSessionByHash"
    | "revokeAllSessionsForUser"
    | "createToken"
    | "consumeToken"
  >;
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

const MIN_PASSWORD_LENGTH = 8;
const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_PASSWORD_TTL_MS = 60 * 60 * 1000;

function validatePasswordStrength(password: string): void {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthServiceError(400, "WEAK_PASSWORD", `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (password.length > 256) {
    throw new AuthServiceError(400, "WEAK_PASSWORD", "Password is too long.");
  }
}

function buildActionUrl(baseUrl: string, path: string, token: string): string {
  const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  url.searchParams.set("token", token);
  return url.toString();
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function createAuthService(deps: AuthServiceDeps) {
  const { repo, config } = deps;
  const sendAuthEmail = deps.sendAuthEmail ?? (async () => undefined);

  const issueSessionPair = async (input: {
    user: AppAuthUser;
    audience: AuthAudience;
    userAgent?: string | null;
    ipAddress?: string | null;
  }) => {
    const refreshToken = generateOpaqueToken(32);
    const refreshTokenHash = sha256Hex(refreshToken);
    const expiresAt = new Date(Date.now() + config.refreshTtlSec * 1000);
    const session = await repo.createSession({
      userId: input.user.id,
      audience: input.audience,
      refreshTokenHash,
      expiresAt,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });
    const accessToken = signAccessToken(
      {
        sub: input.user.id,
        email: input.user.email,
        aud: input.audience,
        sid: session.id,
        emailVerified: Boolean(input.user.email_verified_at),
      },
      config.jwtSecret,
      config.accessTtlSec,
      config.jwtIssuer,
    );
    return {
      accessToken,
      refreshToken,
      expiresIn: config.accessTtlSec,
      user: toPublicUser(input.user),
      sessionId: session.id,
    };
  };

  const resolveBaseUrl = (audience: AuthAudience): string =>
    audience === "admin" && config.adminUrl ? config.adminUrl : config.appUrl;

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

  return {
    async signup(input: {
      email: string;
      password: string;
      displayName?: string;
      username?: string;
      termsAgreed?: boolean;
      ageVerified?: boolean;
      audience?: AuthAudience;
      ipAddress?: string | null;
      userAgent?: string | null;
    }): Promise<{ status: "verification_sent" }> {
      const email = normalizeEmail(input.email || "");
      const audience: AuthAudience = input.audience === "admin" ? "admin" : "customer";
      if (!email || !isAllowedEmailDomain(email)) {
        throw new AuthServiceError(400, "UNSUPPORTED_EMAIL_DOMAIN", "Email provider is not supported.");
      }
      validatePasswordStrength(input.password);

      const existing = await repo.findUserByEmail(email);
      if (existing) {
        // Anti-enumeration: respond identically, notify existing owner asynchronously.
        sendAuthEmail({
          type: "duplicate_signup",
          email,
          audience,
          ipAddress: input.ipAddress ?? undefined,
          userAgent: input.userAgent ?? undefined,
        }).catch(() => undefined);
        return { status: "verification_sent" };
      }

      const passwordHash = await hashPassword(input.password);
      const user = await repo.createUserWithIdentity({
        email,
        passwordHash,
        passwordAlgo: "scrypt",
        emailVerified: false,
        metadata: {
          ...(input.displayName ? { display_name: input.displayName.trim().slice(0, 80) } : {}),
          ...(input.username ? { username: input.username.trim().slice(0, 40) } : {}),
          terms_agreed: Boolean(input.termsAgreed),
          terms_agreed_at: new Date().toISOString(),
          age_verified_at: input.ageVerified ? new Date().toISOString() : undefined,
        },
        provider: "email",
        providerUserId: email,
      });

      const rawToken = generateOpaqueToken(32);
      await repo.createToken({
        userId: user.id,
        purpose: "verify_email",
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + VERIFY_EMAIL_TTL_MS),
      });

      await sendAuthEmail({
        type: "verify_email",
        email: user.email,
        token: rawToken,
        actionUrl: buildActionUrl(resolveBaseUrl(audience), "/verify-email", rawToken),
        audience,
      });

      return { status: "verification_sent" };
    },

    async verifyEmail(rawToken: string): Promise<{ verified: true; user: PublicAuthUser }> {
      if (!rawToken || typeof rawToken !== "string" || rawToken.length < 16) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired verification link.");
      }
      const consumed = await repo.consumeToken("verify_email", sha256Hex(rawToken));
      if (!consumed) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired verification link.");
      }
      await repo.markEmailVerified(consumed.user_id);
      const user = await repo.findUserById(consumed.user_id);
      if (!user) {
        throw new AuthServiceError(404, "USER_NOT_FOUND", "Account not found.");
      }
      return { verified: true, user: toPublicUser(user) };
    },

    async resendVerification(emailRaw: string, audience: AuthAudience = "customer"): Promise<{ sent: true }> {
      const email = normalizeEmail(emailRaw || "");
      if (!email || !isAllowedEmailDomain(email)) {
        return { sent: true };
      }
      const user = await repo.findUserByEmail(email);
      if (!user || user.email_verified_at || user.disabled_at) {
        return { sent: true };
      }
      const rawToken = generateOpaqueToken(32);
      await repo.createToken({
        userId: user.id,
        purpose: "verify_email",
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + VERIFY_EMAIL_TTL_MS),
      });
      await sendAuthEmail({
        type: "verify_email",
        email: user.email,
        token: rawToken,
        actionUrl: buildActionUrl(resolveBaseUrl(audience), "/verify-email", rawToken),
        audience,
      });
      return { sent: true };
    },

    async login(input: {
      email: string;
      password: string;
      audience: AuthAudience;
      userAgent?: string | null;
      ipAddress?: string | null;
    }) {
      const email = normalizeEmail(input.email || "");
      if (!email || !input.password) {
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      const user = await repo.findUserByEmail(email);
      if (!user || !user.password_hash || !user.password_algo) {
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      const { valid, needsRehash } = await verifyPassword(input.password, user.password_hash, user.password_algo);
      if (!valid) {
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      if (user.disabled_at) {
        throw new AuthServiceError(403, "ACCOUNT_DISABLED", "This account has been suspended.");
      }
      if (!user.email_verified_at) {
        throw new AuthServiceError(403, "EMAIL_NOT_VERIFIED", "Please verify your email address before signing in.");
      }
      if (needsRehash) {
        const nextHash = await hashPassword(input.password);
        await repo.updatePassword(user.id, nextHash, "scrypt");
        user.password_hash = nextHash;
        user.password_algo = "scrypt";
      }
      await repo.touchLastSignIn(user.id);
      return issueSessionPair({
        user,
        audience: input.audience,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      });
    },

    async refresh(input: {
      refreshToken: string;
      audience: AuthAudience;
      userAgent?: string | null;
      ipAddress?: string | null;
    }) {
      if (!input.refreshToken) {
        throw new AuthServiceError(401, "INVALID_REFRESH_TOKEN", "Session expired. Please sign in again.");
      }
      const nextRefreshToken = generateOpaqueToken(32);
      const outcome = await repo.rotateSession({
        refreshTokenHash: sha256Hex(input.refreshToken),
        expectedAudience: input.audience,
        newRefreshTokenHash: sha256Hex(nextRefreshToken),
        newExpiresAt: new Date(Date.now() + config.refreshTtlSec * 1000),
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      });
      if (outcome.status === "replay") {
        throw new AuthServiceError(401, "REFRESH_REUSE_DETECTED", "Session invalidated for security. Please sign in again.");
      }
      if (outcome.status !== "ok") {
        throw new AuthServiceError(401, "INVALID_REFRESH_TOKEN", "Session expired. Please sign in again.");
      }
      const accessToken = signAccessToken(
        {
          sub: outcome.user.id,
          email: outcome.user.email,
          aud: input.audience,
          sid: outcome.session.id,
          emailVerified: Boolean(outcome.user.email_verified_at),
        },
        config.jwtSecret,
        config.accessTtlSec,
        config.jwtIssuer,
      );
      return {
        accessToken,
        refreshToken: nextRefreshToken,
        expiresIn: config.accessTtlSec,
        user: toPublicUser(outcome.user),
        sessionId: outcome.session.id,
      };
    },

    async logout(refreshToken?: string | null): Promise<void> {
      if (!refreshToken) return;
      await repo.revokeSessionByHash(sha256Hex(refreshToken));
    },

    async logoutAll(userId: string): Promise<void> {
      await repo.revokeAllSessionsForUser(userId);
    },

    async forgotPassword(emailRaw: string, audience: AuthAudience = "customer"): Promise<{ sent: true }> {
      const email = normalizeEmail(emailRaw || "");
      if (!email || !isAllowedEmailDomain(email)) {
        return { sent: true };
      }
      const user = await repo.findUserByEmail(email);
      if (!user || user.disabled_at) {
        return { sent: true };
      }
      const rawToken = generateOpaqueToken(32);
      await repo.createToken({
        userId: user.id,
        purpose: "reset_password",
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + RESET_PASSWORD_TTL_MS),
      });
      await sendAuthEmail({
        type: "reset_password",
        email: user.email,
        token: rawToken,
        actionUrl: buildActionUrl(resolveBaseUrl(audience), "/reset-password", rawToken),
        audience,
      });
      return { sent: true };
    },

    async resetPassword(rawToken: string, newPassword: string): Promise<{ reset: true }> {
      if (!rawToken || typeof rawToken !== "string" || rawToken.length < 16) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired password reset link.");
      }
      validatePasswordStrength(newPassword);
      const consumed = await repo.consumeToken("reset_password", sha256Hex(rawToken));
      if (!consumed) {
        throw new AuthServiceError(400, "INVALID_TOKEN", "Invalid or expired password reset link.");
      }
      const nextHash = await hashPassword(newPassword);
      await repo.updatePassword(consumed.user_id, nextHash, "scrypt");
      await repo.markEmailVerified(consumed.user_id);
      await repo.revokeAllSessionsForUser(consumed.user_id);
      return { reset: true };
    },

    async changePassword(input: {
      userId: string;
      sessionId: string;
      currentPassword: string;
      newPassword: string;
    }): Promise<{ changed: true }> {
      validatePasswordStrength(input.newPassword);
      const user = await repo.findUserById(input.userId);
      if (!user || user.disabled_at) {
        throw new AuthServiceError(401, "UNAUTHORIZED", "Authentication required.");
      }
      if (!user.password_hash || !user.password_algo) {
        throw new AuthServiceError(400, "NO_PASSWORD_SET", "Use password reset to set a password for this account.");
      }
      const { valid } = await verifyPassword(input.currentPassword, user.password_hash, user.password_algo);
      if (!valid) {
        throw new AuthServiceError(401, "INVALID_CREDENTIALS", "Current password is incorrect.");
      }
      const nextHash = await hashPassword(input.newPassword);
      await repo.updatePassword(user.id, nextHash, "scrypt");
      await repo.revokeAllSessionsForUser(user.id, input.sessionId);
      return { changed: true };
    },

    async completeGoogleLogin(input: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
      audience: AuthAudience;
      userAgent?: string | null;
      ipAddress?: string | null;
    }) {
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
      let user: AppAuthUser | null = null;
      if (existingIdentity) {
        user = await repo.findUserById(existingIdentity.user_id);
      }
      if (!user) {
        const byEmail = await repo.findUserByEmail(profile.email);
        if (byEmail) {
          // Only link to an already-verified email account to prevent pre-hijacking.
          if (!byEmail.email_verified_at) {
            throw new AuthServiceError(
              409,
              "EMAIL_NOT_VERIFIED_COLLISION",
              "Verify your existing email account before linking Google sign-in.",
            );
          }
          user = byEmail;
          await repo.upsertIdentity({
            userId: user.id,
            provider: "google",
            providerUserId: profile.sub,
            providerEmail: profile.email,
          });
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
      return issueSessionPair({
        user,
        audience: input.audience,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      });
    },

    async verifySessionToken(
      accessToken: string,
      expectedAud: AuthAudience,
    ): Promise<{ payload: VerifiedAccessPayload; user: AppAuthUser } | null> {
      const payload = verifyAccessToken(accessToken, expectedAud, config.jwtSecret, config.jwtIssuer);
      if (!payload) return null;
      const activeSession = await repo.findActiveSessionById(payload.sid);
      if (!activeSession || activeSession.user_id !== payload.sub || activeSession.audience !== expectedAud) {
        return null;
      }
      const user = await repo.findUserById(payload.sub);
      if (!user || user.disabled_at) return null;
      return { payload, user };
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
