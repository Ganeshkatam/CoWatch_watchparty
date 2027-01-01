import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { createClient } from "@supabase/supabase-js";
import config from "../config.ts";
import { constantTimeEqual, parseCookieValue, sha256Hex } from "../auth/crypto.ts";

const supabaseUrl = config.SUPABASE_URL || "";
const supabaseSecretKey = config.SUPABASE_SECRET_KEY || "";

if (!supabaseUrl || !supabaseSecretKey) {
  console.warn("Supabase URL or Secret Key is missing from configuration.");
}

// Public client for validating user access tokens
// This intentionally DOES NOT use the secret key, so it cannot bypass RLS
// We just use it to verify the JWT provided by the frontend.
// Wait, we don't have an anon key in the backend. 
// For validating tokens, we just use the secret key to instantiate an admin client,
// but for standard getUser(jwt), it doesn't matter since it sends the JWT directly.
// Actually, to validate a JWT securely, we use supabase.auth.getUser(jwt).

import { postgres } from "./postgres.ts";

export let supabaseAdmin = supabaseUrl && supabaseSecretKey 
  ? createClient(supabaseUrl, supabaseSecretKey) 
  : null as any;

export function setSupabaseAdminForTesting(client: any): void {
  supabaseAdmin = client;
  tokenValidationCache.clear();
  pendingTokenValidations.clear();
}

const TOKEN_CACHE_TTL_MS = 15_000;
const TOKEN_CACHE_MAX_ENTRIES = 500;
type CachedUserResult = {
  user: { id: string; email?: string; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown> } | null;
  expiresAt: number;
  getUserFn: unknown;
};
const tokenValidationCache = new Map<string, CachedUserResult>();
const pendingTokenValidations = new Map<string, { promise: Promise<CachedUserResult["user"]>; getUserFn: unknown }>();

async function resolveVerifiedSupabaseUser(token: string): Promise<CachedUserResult["user"]> {
  if (!supabaseAdmin || !token) return null;
  const getUserFn = supabaseAdmin.auth.getUser;
  const cacheKey = crypto.createHash("sha256").update(token).digest("hex");
  const now = Date.now();

  const cached = tokenValidationCache.get(cacheKey);
  if (cached && cached.getUserFn === getUserFn && cached.expiresAt > now) {
    return cached.user;
  }

  const pendingKey = cacheKey;
  const existingPending = pendingTokenValidations.get(pendingKey);
  if (existingPending && existingPending.getUserFn === getUserFn) {
    return existingPending.promise;
  }

  const lookupPromise = (async (): Promise<CachedUserResult["user"]> => {
    try {
      const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
      if (error || !user) {
        return null;
      }
      if (tokenValidationCache.size >= TOKEN_CACHE_MAX_ENTRIES) {
        const oldestKey = tokenValidationCache.keys().next().value;
        if (oldestKey) tokenValidationCache.delete(oldestKey);
      }
      tokenValidationCache.set(cacheKey, {
        user,
        expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
        getUserFn,
      });
      return user;
    } finally {
      pendingTokenValidations.delete(pendingKey);
    }
  })();

  pendingTokenValidations.set(pendingKey, { promise: lookupPromise, getUserFn });
  return lookupPromise;
}

const CUSTOM_SESSION_CACHE_TTL_MS = 5_000;
const CUSTOM_SESSION_CACHE_MAX_ENTRIES = 500;
const customSessionCache = new Map<string, { user: NonNullable<CachedUserResult["user"]>; expiresAt: number }>();
const pendingCustomSessions = new Map<string, Promise<CachedUserResult["user"]>>();

export function invalidateCustomSessionByHash(tokenHash: string): void {
  if (!tokenHash) return;
  customSessionCache.delete(tokenHash);
}

export function invalidateCustomSessionForUser(userId: string): void {
  if (!userId) return;
  for (const [hash, entry] of customSessionCache.entries()) {
    if (entry.user.id === userId) {
      customSessionCache.delete(hash);
    }
  }
}

/**
 * Validated custom session lookup with a short bounded cache (invalidated immediately on logout,
 * session revocation, password reset, or account disable) plus in-flight deduplication.
 */
async function resolveCustomSessionUser(rawToken: string): Promise<CachedUserResult["user"]> {
  if (!postgres || !rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();

  const cached = customSessionCache.get(tokenHash);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  const inflight = pendingCustomSessions.get(tokenHash);
  if (inflight) {
    return inflight;
  }

  const lookupPromise = (async (): Promise<CachedUserResult["user"]> => {
    try {
      const res = await postgres.query<{
        id: string;
        email: string;
        email_verified_at: string | null;
        raw_user_meta_data: Record<string, unknown> | null;
      }>(
        `SELECT u.id, u.email, u.email_verified_at, u.raw_user_meta_data
         FROM app_auth.user_sessions s
         INNER JOIN app_auth.users u ON u.id = s.user_id
         WHERE s.token_hash = $1
           AND s.audience = 'customer'
           AND s.revoked_at IS NULL
           AND s.mfa_pending = false
           AND s.idle_expires_at > clock_timestamp()
           AND s.abs_expires_at > clock_timestamp()
           AND u.disabled_at IS NULL
         LIMIT 1`,
        [tokenHash],
      );
      const row = res.rows[0];
      if (!row) {
        customSessionCache.delete(tokenHash);
        return null;
      }
      const user = {
        id: row.id,
        email: row.email,
        email_confirmed_at: row.email_verified_at,
        user_metadata: row.raw_user_meta_data || {},
      };
      if (customSessionCache.size >= CUSTOM_SESSION_CACHE_MAX_ENTRIES) {
        const oldestKey = customSessionCache.keys().next().value;
        if (oldestKey) customSessionCache.delete(oldestKey);
      }
      customSessionCache.set(tokenHash, {
        user,
        expiresAt: Date.now() + CUSTOM_SESSION_CACHE_TTL_MS,
      });
      return user;
    } catch (err) {
      console.error("[CustomAuth] Session validation error:", err);
      return null;
    } finally {
      pendingCustomSessions.delete(tokenHash);
    }
  })();

  pendingCustomSessions.set(tokenHash, lookupPromise);
  return lookupPromise;
}

export async function validateToken(token: string, requireConfirmation: boolean = true) {
  if (!token) {
    return undefined;
  }
  if (config.AUTH_ENGINE === "custom") {
    const user = await resolveCustomSessionUser(token);
    if (!user) return undefined;
    if (requireConfirmation && user.email_confirmed_at == null) {
      return "EMAIL_NOT_VERIFIED";
    }
    return { uid: user.id, email: user.email, email_verified: user.email_confirmed_at != null };
  }
  if (!supabaseAdmin) {
    return undefined;
  }
  try {
    const user = await resolveVerifiedSupabaseUser(token);
    if (!user) {
      return undefined;
    }
    if (requireConfirmation && user.email_confirmed_at == null) {
      return "EMAIL_NOT_VERIFIED";
    }
    return { uid: user.id, email: user.email, email_verified: user.email_confirmed_at != null };
  } catch (e) {
    console.log(e);
    return undefined;
  }
}

/**
 * Authoritative JWT token validation. Identity is derived strictly from the verified
 * Supabase Auth user subject (user.id). Any caller-supplied UID parameter is strictly
 * checked against user.id and rejected on mismatch.
 */
export interface ValidatedUserToken {
  uid: string;
  email?: string;
  email_verified: boolean;
  user_metadata?: Record<string, unknown>;
}

export async function validateUserToken(
  uidOrToken: string,
  token?: string,
  requireConfirmation: boolean = true
): Promise<ValidatedUserToken | "EMAIL_NOT_VERIFIED" | undefined> {
  const actualToken = token || uidOrToken;
  const claimedUid = token ? uidOrToken : undefined;
  if (!actualToken) {
    return undefined;
  }
  if (config.AUTH_ENGINE === "custom") {
    const user = await resolveCustomSessionUser(actualToken);
    if (!user) return undefined;
    if (claimedUid && claimedUid !== user.id) return undefined;
    if (requireConfirmation && user.email_confirmed_at == null) return "EMAIL_NOT_VERIFIED";
    return {
      uid: user.id,
      email: user.email,
      email_verified: user.email_confirmed_at != null,
      user_metadata: user.user_metadata as Record<string, unknown> | undefined,
    };
  }
  if (!supabaseAdmin) {
    return undefined;
  }
  try {
    const user = await resolveVerifiedSupabaseUser(actualToken);
    if (!user) {
      return undefined;
    }
    if (claimedUid && claimedUid !== user.id) {
      // Caller specified a target uid that does not match the authoritative token's user.id
      return undefined;
    }

    if (requireConfirmation) {
      // Standard Supabase email confirmation check
      if (user.email_confirmed_at == null) {
        return "EMAIL_NOT_VERIFIED";
      }
    }

    return {
      uid: user.id,
      email: user.email,
      email_verified: user.email_confirmed_at != null,
      user_metadata: user.user_metadata as Record<string, unknown> | undefined,
    };
  } catch (e) {
    console.log(e);
    return undefined;
  }
}

// Administrative operations (bypass RLS)
export async function getUserByEmail(email: string) {
  const cleanEmail = email.trim().toLowerCase();
  if (config.AUTH_ENGINE === "custom") {
    try {
      const result = await postgres?.query<{ id: string; email: string }>(
        "SELECT id, email FROM app_auth.users WHERE lower(email) = $1 LIMIT 1",
        [cleanEmail],
      );
      if (result && result.rows.length > 0) {
        return { uid: result.rows[0].id, email: result.rows[0].email };
      }
      return null;
    } catch (e: any) {
      console.log(email, e.message);
      return null;
    }
  }
  if (!supabaseUrl || !supabaseSecretKey) return null;
  try {
    // Supabase JS doesn't have a direct getUserByEmail, but we can query auth.users directly since we have pg connected as superuser.
    const result = await postgres?.query("SELECT id, email FROM auth.users WHERE lower(email) = $1 LIMIT 1", [cleanEmail]);
    if (result && result.rows.length > 0) {
      return { uid: result.rows[0].id, email: result.rows[0].email };
    }
  } catch (e: any) {
    console.log(email, e.message);
  }

  // Fallback to Supabase Admin API (paginated up to 10 pages / 1000 users)
  try {
    if (supabaseAdmin?.auth?.admin?.listUsers) {
      const perPage = 100;
      const maxPages = 10;
      for (let page = 1; page <= maxPages; page++) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
        if (error || !data?.users || data.users.length === 0) break;
        const found = data.users.find((u: any) => u.email && u.email.trim().toLowerCase() === cleanEmail);
        if (found) {
          return { uid: found.id, email: found.email };
        }
        if (data.users.length < perPage) break;
      }
    }
  } catch (e: any) {
    console.log("Supabase listUsers fallback error:", e?.message);
  }

  return null;
}

export async function getUser(uid: string) {
  if (config.AUTH_ENGINE === "custom") {
    if (!postgres) return null;
    try {
      const res = await postgres.query(
        `SELECT id, email, email_verified_at, raw_user_meta_data, last_sign_in_at, created_at, updated_at
         FROM app_auth.users WHERE id = $1::uuid LIMIT 1`,
        [uid],
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        email: row.email,
        email_confirmed_at: row.email_verified_at,
        user_metadata: row.raw_user_meta_data || {},
        last_sign_in_at: row.last_sign_in_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    } catch {
      return null;
    }
  }
  if (!supabaseUrl || !supabaseSecretKey) return null;
  try {
    const { data: { user }, error } = await supabaseAdmin.auth.admin.getUserById(uid);
    if (error) throw error;
    return user;
  } catch(e) {
    return null;
  }
}

export async function getUserEmail(uid: string) {
  const user = await getUser(uid);
  return user?.email ?? null;
}

export async function deleteUser(uid: string) {
  if (config.AUTH_ENGINE === "custom") {
    if (!postgres) return null;
    const res = await postgres.query(`DELETE FROM app_auth.users WHERE id = $1::uuid`, [uid]);
    return { data: { deleted: (res.rowCount ?? 0) > 0 }, error: null };
  }
  if (!supabaseUrl || !supabaseSecretKey) return null;
  return supabaseAdmin.auth.admin.deleteUser(uid);
}

/**
 * Extracts the customer auth credential from an HTTP request.
 * - "custom": strictly reads the HttpOnly `cw_sid` cookie.
 * - "supabase" (default): strictly reads the `Authorization: Bearer <jwt>` header.
 */
export function extractCustomerToken(req: {
  headers?: { authorization?: string | string[]; cookie?: string | string[] };
}): string | undefined {
  if (config.AUTH_ENGINE === "custom") {
    return parseCookieValue(req.headers?.cookie, "cw_sid") ?? undefined;
  }
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === "string") {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match?.[1]?.trim() || undefined;
  }
  return undefined;
}

/**
 * Extracts the customer auth credential from a Socket.IO handshake.
 * - "custom": strictly reads the HttpOnly `cw_sid` cookie from handshake headers.
 * - "supabase" (default): strictly reads `handshake.auth.token`.
 */
export function extractCustomerSocketToken(handshake: {
  auth?: { token?: unknown };
  headers?: { cookie?: string | string[] };
}): string | undefined {
  if (config.AUTH_ENGINE === "custom") {
    return parseCookieValue(handshake.headers?.cookie, "cw_sid") ?? undefined;
  }
  return typeof handshake.auth?.token === "string" && handshake.auth.token.trim()
    ? handshake.auth.token.trim()
    : undefined;
}

const CSRF_SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const CSRF_EXEMPT_PREFIXES = [
  "/api/auth/",
  "/api/admin/",
  "/api/webhooks/",
  "/api/internal/",
  "/api/email-service/",
  "/api/operator/",
  "/api/feedback",
];

/**
 * Enforces synchronizer CSRF validation (`x-csrf-token`) on state-changing HTTP
 * requests authenticated via the `cw_sid` cookie when `AUTH_ENGINE=custom`.
 */
export async function requireCustomCookieCsrfMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (config.AUTH_ENGINE !== "custom" || CSRF_SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }
  if (CSRF_EXEMPT_PREFIXES.some((prefix) => req.path.startsWith(prefix))) {
    next();
    return;
  }
  const rawCookie = parseCookieValue(req.headers.cookie, "cw_sid");
  if (!rawCookie) {
    next();
    return;
  }
  if (!postgres) {
    res.status(503).json({ error: "Authentication service unavailable" });
    return;
  }
  const csrfHeader = req.headers["x-csrf-token"];
  if (typeof csrfHeader !== "string" || csrfHeader.trim().length < 16) {
    res.status(403).json({ error: "Invalid or missing CSRF token" });
    return;
  }
  try {
    const result = await postgres.query<{ csrf_token_hash: string; disabled_at: string | null }>(
      `SELECT s.csrf_token_hash, u.disabled_at
       FROM app_auth.user_sessions s
       INNER JOIN app_auth.users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.audience = 'customer'
         AND s.revoked_at IS NULL
         AND s.mfa_pending = false
         AND s.idle_expires_at > clock_timestamp()
         AND s.abs_expires_at > clock_timestamp()
       LIMIT 1`,
      [sha256Hex(rawCookie)],
    );
    const row = result.rows[0];
    if (!row || row.disabled_at) {
      res.status(401).json({ error: "Invalid or expired session" });
      return;
    }
    if (!constantTimeEqual(sha256Hex(csrfHeader.trim()), row.csrf_token_hash)) {
      res.status(403).json({ error: "Invalid or missing CSRF token" });
      return;
    }
    next();
  } catch (err) {
    console.error("[CustomAuth] CSRF validation error:", err);
    res.status(503).json({ error: "Authentication service unavailable" });
  }
}
