import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import config from "../config.ts";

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

/**
 * Pure token validation extracting the verified user subject from Supabase Auth.
 */
export async function validateToken(token: string, requireConfirmation: boolean = true) {
  if (!supabaseAdmin || !token) {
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
  if (!supabaseAdmin || !actualToken) {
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
  if (!supabaseUrl || !supabaseSecretKey) return null;
  const cleanEmail = email.trim().toLowerCase();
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
  if (!supabaseUrl || !supabaseSecretKey) return null;
  const user = await getUser(uid);
  return user?.email;
}

export async function deleteUser(uid: string) {
  if (!supabaseUrl || !supabaseSecretKey) return null;
  return supabaseAdmin.auth.admin.deleteUser(uid);
}
