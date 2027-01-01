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
import {
  ROLE_PERMISSIONS,
  hasPermission,
  isAllowedAdminOrigin,
  isValidAdminRole,
  resolveAdminSession,
  type AdminPermission,
  type AdminPrincipal,
} from './adminAuth.ts';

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
  principal?: AdminPrincipal;
  statusCode?: 401 | 403 | 503;
  error?: string;
}

export interface OperatorAuthOptions {
  requiredPermission?: AdminPermission;
  requireCsrf?: boolean;
}

export interface SupabaseAuthAdminLike {
  auth: {
    getUser: (token: string) => Promise<{
      data: { user: { id: string; email?: string; email_confirmed_at?: string | null; app_metadata?: { role?: string; is_admin?: boolean } } | null };
      error: unknown;
    }>;
  };
}

export async function authenticateOperator(
  req: Request | { headers?: Record<string, string | string[] | undefined>; method?: string },
  customSupabaseClient?: SupabaseAuthAdminLike,
  options?: OperatorAuthOptions,
): Promise<OperatorAuthResult> {
  // Enforce: Operator keys are accepted EXCLUSIVELY via HTTP headers.
  // Query parameters (?key=...) are strictly forbidden to prevent credential leakage in logs, history, and referrers.
  const operatorKey =
    req.headers?.["x-operator-key"] ||
    req.headers?.["x-stats-key"];

  if (config.STATS_KEY && timingSafeEqualStrings(operatorKey, config.STATS_KEY)) {
    return { authorized: true, operatorId: "system-operator" };
  }

  const isMutating = typeof req.method === "string" && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase());

  if (config.AUTH_ENGINE === "custom" && !customSupabaseClient && defaultPostgres) {
    if (isMutating && !isAllowedAdminOrigin(req as Request)) {
      return { authorized: false, statusCode: 403, error: "Origin not permitted for administrative action" };
    }
    const resolved = await resolveAdminSession(req as Request, { postgres: defaultPostgres });
    if (!resolved.authorized || !resolved.principal) {
      return {
        authorized: false,
        statusCode: resolved.statusCode || 403,
        error: resolved.error || "Unauthorized operator access",
      };
    }
    if (options?.requiredPermission && !hasPermission(resolved.principal, options.requiredPermission)) {
      return {
        authorized: false,
        statusCode: 403,
        error: "Insufficient administrator permissions",
      };
    }
    return {
      authorized: true,
      operatorId: resolved.principal.userId,
      principal: resolved.principal,
    };
  }

  const authHeader = req.headers?.authorization;
  if (authHeader && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      const client = customSupabaseClient || supabaseAdmin;
      const { data: { user }, error } = await client.auth.getUser(token);
      if (!error && user) {
        if (user.email_confirmed_at === null) {
          return { authorized: false, statusCode: 403, error: "Verified email is required for operator access" };
        }
        // Enforce: ONLY server-controlled app_metadata or active public.admin_members row is authoritative.
        const isAdmin =
          user.app_metadata?.role === "admin" ||
          user.app_metadata?.is_admin === true;
        if (isAdmin) {
          const principal: AdminPrincipal = {
            userId: user.id,
            email: user.email || user.id,
            role: "super_admin",
            permissions: ROLE_PERMISSIONS.super_admin,
          };
          return { authorized: true, operatorId: user.id, principal };
        }
        if (defaultPostgres && !customSupabaseClient) {
          const memberRes = await defaultPostgres.query<{ role: string }>(
            `SELECT role FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL LIMIT 1`,
            [user.id],
          ).catch(() => ({ rows: [] }));
          const rawRole = memberRes.rows[0]?.role;
          if (rawRole && isValidAdminRole(rawRole)) {
            const principal: AdminPrincipal = {
              userId: user.id,
              email: user.email || user.id,
              role: rawRole,
              permissions: ROLE_PERMISSIONS[rawRole],
            };
            if (options?.requiredPermission && !hasPermission(principal, options.requiredPermission)) {
              return { authorized: false, statusCode: 403, error: "Insufficient administrator permissions" };
            }
            return { authorized: true, operatorId: user.id, principal };
          }
        }
      }
    } catch {
      // Return unauthenticated on any JWT resolution error
    }
  }

  return { authorized: false };
}
