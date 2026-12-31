/**
 * Centralized Operator & Admin Authorization Engine
 *
 * INVARIANTS:
 * 1. Derives operator identity and admin authority strictly from server-managed claims:
 *    - Valid STATS_KEY passed exclusively via HTTP headers (x-operator-key, x-stats-key)
 *    - Supabase verified JWT with server-controlled app_metadata.role === 'admin'
 *    - Supabase verified JWT with server-controlled app_metadata.is_admin === true
 * 2. NEVER derives operator credentials from URL query parameters (?key=...).
 * 3. NEVER trusts client-writable claims (such as user_metadata).
 * 4. All administrative REST routes (/api/admin/*) and operational metrics endpoints must flow through this choke-point.
 */

import crypto from 'node:crypto';
import type { Request } from 'express';
import config from '../config.ts';
import { supabaseAdmin } from './supabase.ts';
import { postgres as defaultPostgres } from './postgres.ts';
import { parseCookieValue, sha256Hex } from '../auth/crypto.ts';

export function timingSafeEqualStrings(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length === 0 || b.length === 0) {
    return false;
  }
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface OperatorAuthResult {
  authorized: boolean;
  operatorId?: string;
}

export interface SupabaseAuthAdminLike {
  auth: {
    getUser: (token: string) => Promise<{
      data: { user: { id: string; app_metadata?: { role?: string; is_admin?: boolean } } | null };
      error: unknown;
    }>;
  };
}

export async function authenticateOperator(
  req: Request | { headers?: Record<string, string | string[] | undefined> },
  customSupabaseClient?: SupabaseAuthAdminLike
): Promise<OperatorAuthResult> {
  // Enforce: Operator keys are accepted EXCLUSIVELY via HTTP headers.
  // Query parameters (?key=...) are strictly forbidden to prevent credential leakage in logs, history, and referrers.
  const operatorKey =
    req.headers?.["x-operator-key"] ||
    req.headers?.["x-stats-key"];

  if (config.STATS_KEY && timingSafeEqualStrings(operatorKey, config.STATS_KEY)) {
    return { authorized: true, operatorId: "system-operator" };
  }

  if (config.AUTH_ENGINE === "custom" && !customSupabaseClient && defaultPostgres) {
    const rawCookie = parseCookieValue(req.headers?.cookie, "cw_admin_sid");
    if (rawCookie) {
      try {
        const res = await defaultPostgres.query<{ user_id: string }>(
          `SELECT s.user_id
           FROM app_auth.user_sessions s
           INNER JOIN app_auth.users u ON u.id = s.user_id
           INNER JOIN public.admin_members am ON am.user_id = u.id AND am.revoked_at IS NULL
           WHERE s.token_hash = $1
             AND s.audience = 'admin'
             AND s.mfa_pending = false
             AND s.mfa_verified_at IS NOT NULL
             AND s.revoked_at IS NULL
             AND s.idle_expires_at > clock_timestamp()
             AND s.abs_expires_at > clock_timestamp()
             AND u.disabled_at IS NULL
             AND u.email_verified_at IS NOT NULL
           LIMIT 1`,
          [sha256Hex(rawCookie)],
        );
        if (res.rows[0]?.user_id) {
          return { authorized: true, operatorId: res.rows[0].user_id };
        }
      } catch {
        // Fall through to unauthenticated
      }
    }
    return { authorized: false };
  }

  const authHeader = req.headers?.authorization;
  if (authHeader && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      const client = customSupabaseClient || supabaseAdmin;
      const { data: { user }, error } = await client.auth.getUser(token);
      if (!error && user) {
        // Enforce: ONLY server-controlled app_metadata or active public.admin_members row is authoritative.
        const isAdmin =
          user.app_metadata?.role === "admin" ||
          user.app_metadata?.is_admin === true;
        if (isAdmin) {
          return { authorized: true, operatorId: user.id };
        }
        if (defaultPostgres && !customSupabaseClient) {
          const memberRes = await defaultPostgres.query<{ role: string }>(
            `SELECT role FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL LIMIT 1`,
            [user.id],
          ).catch(() => ({ rows: [] }));
          if (memberRes.rows.length > 0) {
            return { authorized: true, operatorId: user.id };
          }
        }
      }
    } catch {
      // Return unauthenticated on any JWT resolution error
    }
  }

  return { authorized: false };
}
