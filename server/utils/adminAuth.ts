/**
 * Authoritative Admin RBAC & Immutable Audit Logging Engine
 *
 * INVARIANTS:
 * 1. Derives actor identity strictly from verified Supabase JWT (Bearer header only; no cookies/query tokens).
 * 2. Authoritative role comes from active (revoked_at IS NULL) row in public.admin_members.
 *    Never trusts client-writable claims (user_metadata) or client-supplied role headers/body fields.
 * 3. Every privileged admin mutation writes an immutable row to public.admin_audit_logs.
 * 4. Mutating requests carrying an Origin header must match configured allowed/admin origins (defense-in-depth).
 */

import type { Request, Response, NextFunction } from "express";
import type { Pool } from "pg";
import config from "../config.ts";
import { postgres as defaultPostgres } from "./postgres.ts";
import { supabaseAdmin as defaultSupabaseAdmin } from "./supabase.ts";
import { getClientIp } from "./rateLimit.ts";
import { constantTimeEqual, parseCookieValue, sha256Hex } from "../auth/crypto.ts";

export type AdminRole = "super_admin" | "moderator" | "support" | "analyst";

export type AdminPermission =
  | "overview:read"
  | "users:read"
  | "users:write"
  | "rooms:read"
  | "rooms:moderate"
  | "moderation:read"
  | "moderation:write"
  | "subscriptions:read"
  | "subscriptions:write"
  | "announcements:read"
  | "announcements:write"
  | "emails:read"
  | "emails:write"
  | "system:read"
  | "audit:read"
  | "access:manage";

export const ADMIN_ROLES: readonly AdminRole[] = [
  "super_admin",
  "moderator",
  "support",
  "analyst",
] as const;

export const ROLE_PERMISSIONS: Readonly<Record<AdminRole, readonly AdminPermission[]>> = {
  super_admin: [
    "overview:read",
    "users:read",
    "users:write",
    "rooms:read",
    "rooms:moderate",
    "moderation:read",
    "moderation:write",
    "subscriptions:read",
    "subscriptions:write",
    "announcements:read",
    "announcements:write",
    "emails:read",
    "emails:write",
    "system:read",
    "audit:read",
    "access:manage",
  ],
  moderator: [
    "overview:read",
    "users:read",
    "users:write",
    "rooms:read",
    "rooms:moderate",
    "moderation:read",
    "moderation:write",
    "announcements:read",
    "audit:read",
  ],
  support: [
    "overview:read",
    "users:read",
    "rooms:read",
    "moderation:read",
    "moderation:write",
    "subscriptions:read",
    "announcements:read",
    "emails:read",
    "emails:write",
  ],
  analyst: [
    "overview:read",
    "users:read",
    "rooms:read",
    "moderation:read",
    "subscriptions:read",
    "announcements:read",
    "emails:read",
    "system:read",
    "audit:read",
  ],
};

export interface AdminPrincipal {
  userId: string;
  email: string;
  role: AdminRole;
  permissions: readonly AdminPermission[];
  displayName?: string | null;
}

export interface AdminAuthResult {
  authorized: boolean;
  statusCode?: 401 | 403 | 503;
  error?: string;
  principal?: AdminPrincipal;
}

export interface AdminAuthDeps {
  postgres?: Pick<Pool, "query"> | null;
  supabaseAdmin?: {
    auth: {
      getUser: (token: string) => Promise<{
        data: {
          user: {
            id: string;
            email?: string;
            email_confirmed_at?: string | null;
            user_metadata?: Record<string, unknown>;
          } | null;
        };
        error: unknown;
      }>;
    };
  } | null;
}

export interface AdminAuditEntry {
  actor: AdminPrincipal;
  action: string;
  targetType: string;
  targetId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  reason?: string | null;
  req?: Request;
}

export function isValidAdminRole(value: unknown): value is AdminRole {
  return typeof value === "string" && (ADMIN_ROLES as readonly string[]).includes(value);
}

export function hasPermission(principal: AdminPrincipal, permission: AdminPermission): boolean {
  return principal.permissions.includes(permission);
}

export function parseAdminOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawAdmin = typeof (config as Record<string, unknown>).ADMIN_ORIGINS === "string"
    ? String((config as Record<string, unknown>).ADMIN_ORIGINS)
    : "";
  for (const item of rawAdmin.split(",")) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      origins.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin entry
    }
  }
  return origins;
}

export function isAllowedAdminOrigin(req: Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== "string") {
    return true;
  }
  if (process.env.NODE_ENV !== "production") {
    return true;
  }
  const allowed = new Set<string>(config.ALLOWED_ORIGINS);
  for (const o of parseAdminOrigins()) allowed.add(o);
  if (config.APP_URL) {
    try {
      allowed.add(new URL(config.APP_URL).origin);
    } catch {
      // ignore
    }
  }
  return allowed.has(originHeader);
}

export async function resolveAdminSession(
  req: Request,
  deps?: AdminAuthDeps,
): Promise<AdminAuthResult> {
  const db = deps?.postgres !== undefined ? deps.postgres : defaultPostgres;

  // Custom backend-owned auth mode: opaque `cw_admin_sid` HttpOnly cookie + mandatory MFA + CSRF on mutations
  if (config.AUTH_ENGINE === "custom") {
    const rawCookie = parseCookieValue(req.headers.cookie, "cw_admin_sid");
    if (!rawCookie) {
      return { authorized: false, statusCode: 401, error: "Authentication required" };
    }
    if (!db) {
      return { authorized: false, statusCode: 503, error: "Database unavailable" };
    }
    try {
      const res = await db.query<{
        user_id: string;
        email: string;
        email_verified_at: string | null;
        disabled_at: string | null;
        mfa_pending: boolean;
        mfa_verified_at: string | null;
        csrf_token_hash: string;
        role: string;
        display_name: string | null;
      }>(
        `SELECT u.id AS user_id, u.email, u.email_verified_at, u.disabled_at,
                s.mfa_pending, s.mfa_verified_at, s.csrf_token_hash,
                am.role, p.display_name
         FROM app_auth.user_sessions s
         INNER JOIN app_auth.users u ON u.id = s.user_id
         INNER JOIN public.admin_members am ON am.user_id = u.id AND am.revoked_at IS NULL
         LEFT JOIN public.profiles p ON p.id = u.id
         WHERE s.token_hash = $1
           AND s.audience = 'admin'
           AND s.revoked_at IS NULL
           AND s.idle_expires_at > clock_timestamp()
           AND s.abs_expires_at > clock_timestamp()
         LIMIT 1`,
        [sha256Hex(rawCookie)],
      );
      const row = res.rows[0];
      if (!row || row.disabled_at) {
        return { authorized: false, statusCode: 401, error: "Invalid or expired session" };
      }
      if (!row.email_verified_at) {
        return { authorized: false, statusCode: 403, error: "Verified email is required for admin access" };
      }
      if (row.mfa_pending || !row.mfa_verified_at) {
        return { authorized: false, statusCode: 403, error: "Multi-factor authentication verification required" };
      }
      if (!isValidAdminRole(row.role)) {
        return { authorized: false, statusCode: 403, error: "Admin access is not enabled for this account" };
      }
      if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase())) {
        const csrfHeader = req.headers["x-csrf-token"];
        if (typeof csrfHeader !== "string" || csrfHeader.length < 16 || !constantTimeEqual(sha256Hex(csrfHeader.trim()), row.csrf_token_hash)) {
          return { authorized: false, statusCode: 403, error: "Invalid or missing CSRF token" };
        }
      }
      return {
        authorized: true,
        principal: {
          userId: row.user_id,
          email: row.email,
          role: row.role,
          permissions: ROLE_PERMISSIONS[row.role],
          displayName: row.display_name,
        },
      };
    } catch (err) {
      console.error("[AdminAuth] Failed to resolve custom admin session:", err);
      return { authorized: false, statusCode: 503, error: "Unable to verify administrator session" };
    }
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return { authorized: false, statusCode: 401, error: "Authentication required" };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { authorized: false, statusCode: 401, error: "Bearer token missing" };
  }

  const sb = deps?.supabaseAdmin !== undefined ? deps.supabaseAdmin : defaultSupabaseAdmin;

  if (!sb) {
    return { authorized: false, statusCode: 503, error: "Authentication service unavailable" };
  }
  if (!db) {
    return { authorized: false, statusCode: 503, error: "Database unavailable" };
  }

  let verifiedUser: {
    id: string;
    email?: string;
    email_confirmed_at?: string | null;
  };
  try {
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user?.id) {
      return { authorized: false, statusCode: 401, error: "Invalid or expired session token" };
    }
    verifiedUser = data.user;
  } catch {
    return { authorized: false, statusCode: 401, error: "Failed to verify session token" };
  }

  if (!verifiedUser.email_confirmed_at) {
    return { authorized: false, statusCode: 403, error: "Verified email is required for admin access" };
  }

  try {
    const res = await db.query<{
      user_id: string;
      role: string;
      display_name: string | null;
    }>(
      `SELECT am.user_id, am.role, p.display_name
       FROM public.admin_members am
       LEFT JOIN public.profiles p ON p.id = am.user_id
       WHERE am.user_id = $1::uuid
         AND am.revoked_at IS NULL
       LIMIT 1`,
      [verifiedUser.id],
    );

    const row = res.rows[0];
    if (!row || !isValidAdminRole(row.role)) {
      return { authorized: false, statusCode: 403, error: "Admin access is not enabled for this account" };
    }

    return {
      authorized: true,
      principal: {
        userId: verifiedUser.id,
        email: verifiedUser.email || "",
        role: row.role,
        permissions: ROLE_PERMISSIONS[row.role],
        displayName: row.display_name,
      },
    };
  } catch (err) {
    console.error("[AdminAuth] Failed to query admin_members:", err);
    return { authorized: false, statusCode: 503, error: "Unable to verify administrator role" };
  }
}

export function createAdminPermissionMiddleware(
  permission?: AdminPermission,
  deps?: AdminAuthDeps,
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Reject cross-origin mutating requests from unauthorized origins (defense-in-depth alongside Bearer-only auth)
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase()) && !isAllowedAdminOrigin(req)) {
      res.status(403).json({ error: "Origin not permitted for administrative action" });
      return;
    }

    const result = await resolveAdminSession(req, deps);
    if (!result.authorized || !result.principal) {
      res.status(result.statusCode || 403).json({ error: result.error || "Forbidden" });
      return;
    }

    if (permission && !hasPermission(result.principal, permission)) {
      res.status(403).json({
        error: "Insufficient administrator permissions",
        requiredPermission: permission,
        role: result.principal.role,
      });
      return;
    }

    (req as Request & { admin?: AdminPrincipal }).admin = result.principal;
    next();
  };
}

export async function recordAdminAuditLog(
  db: Pick<Pool, "query">,
  entry: AdminAuditEntry,
): Promise<void> {
  const ipAddress = entry.req ? getClientIp(entry.req) : null;
  const userAgent = entry.req
    ? String(entry.req.headers["user-agent"] || "").slice(0, 512) || null
    : null;
  const safeReason = typeof entry.reason === "string" ? entry.reason.trim().slice(0, 1000) || null : null;

  await db.query(
    `INSERT INTO public.admin_audit_logs (
      actor_id, actor_label, actor_role, action, target_type, target_id,
      before_state, after_state, reason, ip_address, user_agent
    ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
    [
      entry.actor.userId,
      entry.actor.email || entry.actor.displayName || entry.actor.userId,
      entry.actor.role,
      entry.action,
      entry.targetType,
      entry.targetId ?? null,
      entry.beforeState ? JSON.stringify(entry.beforeState) : null,
      entry.afterState ? JSON.stringify(entry.afterState) : null,
      safeReason,
      ipAddress,
      userAgent,
    ],
  );
}
