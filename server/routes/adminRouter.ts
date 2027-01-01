/**
 * CoWatch Platform Admin Router
 *
 * Mounts strictly authorized, RBAC-gated administrative APIs under /api/admin/*:
 *   1. Session & Role:      GET  /api/admin/me
 *   2. Overview:            GET  /api/admin/overview
 *   3. Users:               GET  /api/admin/users, GET /api/admin/users/:id,
 *                           PATCH /api/admin/users/:id/access,
 *                           POST /api/admin/users/:id/suspension
 *   4. Rooms:               GET  /api/admin/rooms, GET /api/admin/rooms/:id,
 *                           POST /api/admin/rooms/:id/end,
 *                           PATCH /api/admin/rooms/:id/chat
 *   5. Moderation:          GET  /api/admin/moderation/reports,
 *                           PATCH /api/admin/moderation/reports/:id,
 *                           GET  /api/admin/moderation/bans,
 *                           DELETE /api/admin/moderation/bans/:id
 *      (Feedback triage reuses existing operatorRouter: /api/admin/feedback*)
 *   6. Subscriptions:       GET  /api/admin/subscriptions/plans,
 *                           GET  /api/admin/subscriptions/accounts,
 *                           PATCH /api/admin/subscriptions/accounts/:userId
 *   7. Notifications:       GET  /api/admin/announcements,
 *                           POST /api/admin/announcements,
 *                           PATCH /api/admin/announcements/:id,
 *                           DELETE /api/admin/announcements/:id,
 *                           POST /api/admin/notifications/broadcast
 *   8. Email Operations:    GET  /api/admin/emails/summary,
 *                           GET  /api/admin/emails/outbox,
 *                           POST /api/admin/emails/outbox/:id/retry,
 *                           GET  /api/admin/emails/suppressions,
 *                           DELETE /api/admin/emails/suppressions/:hash
 *   9. System Operations:   GET  /api/admin/system/health
 *  10. Audit Logs:          GET  /api/admin/audit-logs
 *  11. Access Control:      GET  /api/admin/access/members,
 *                           POST /api/admin/access/members,
 *                           PATCH /api/admin/access/members/:userId,
 *                           DELETE /api/admin/access/members/:userId
 */

import express, { type Request, type Response, Router } from "express";
import type { Pool } from "pg";
import type { Server } from "socket.io";
import type { Room } from "../room.ts";
import config from "../config.ts";
import { postgres as defaultPostgres } from "../utils/postgres.ts";
import { supabaseAdmin as defaultSupabaseAdmin } from "../utils/supabase.ts";
import { coreRedis, edgeRedis, metricsRedis, RedisMetrics } from "../utils/redis.ts";
import { createAuthRepository } from "../auth/repository.ts";
import { emitNotificationCreated } from "../notifications/notificationSocketNamespace.ts";
import { createHash, randomBytes } from "node:crypto";
import {
  ADMIN_ROLES,
  ROLE_PERMISSIONS,
  createAdminPermissionMiddleware,
  isValidAdminRole,
  recordAdminAuditLog,
  type AdminAuthDeps,
  type AdminPermission,
  type AdminPrincipal,
} from "../utils/adminAuth.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_HASH_RE = /^[0-9a-f]{64}$/i;
const SAFE_KEY_RE = /^[a-z0-9._-]+$/i;
const MAX_PAGINATION_PAGE = 10000;
const REPORT_STATUSES = ["pending", "investigating", "resolved", "dismissed"] as const;

function rejectUnexpectedBodyKeys(req: Request, res: Response, allowedKeys: readonly string[]): boolean {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return false;
  }
  const allow = new Set(allowedKeys);
  const unexpected = Object.keys(req.body).filter((key) => !allow.has(key));
  if (unexpected.length > 0) {
    res.status(400).json({ error: "Payload contains unrecognized or server-managed fields" });
    return true;
  }
  return false;
}

function getAuthSql() {
  const isCustom = config.AUTH_ENGINE === "custom";
  return {
    isCustom,
    table: isCustom ? "app_auth.users" : "auth.users",
    verifiedCol: isCustom ? "email_verified_at" : "email_confirmed_at",
    bannedCol: isCustom ? "disabled_at" : "banned_until",
    providerExpr: isCustom
      ? "(SELECT i.provider FROM app_auth.identities i WHERE i.user_id = u.id ORDER BY i.created_at ASC LIMIT 1)"
      : "u.raw_app_meta_data->>'provider'",
  };
}
const ANNOUNCEMENT_LEVELS = ["info", "warning", "maintenance", "critical"] as const;

type AuthedRequest = Request & { admin?: AdminPrincipal };

function parsePagination(query: Request["query"], maxLimit = 50) {
  const rawPage = Number(query.page);
  const rawLimit = Number(query.limit);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? Math.min(MAX_PAGINATION_PAGE, rawPage) : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(maxLimit, rawLimit) : 20;
  return { page, limit, offset: (page - 1) * limit };
}

function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return (parsed.protocol === "https:" || (process.env.NODE_ENV !== "production" && parsed.protocol === "http:")) &&
      !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function computePctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous <= 0) {
    return current === 0 ? 0 : null;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function parseOptionalBoundedInt(value: unknown, min: number, max: number): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`INVALID_INT:${min}:${max}`);
  }
  return n;
}

export interface AdminRouterOptions {
  postgres?: Pick<Pool, "query"> | null;
  supabaseAdmin?: {
    auth: {
      getUser: (token: string) => Promise<{
        data: { user: { id: string; email?: string; email_confirmed_at?: string | null } | null };
        error: unknown;
      }>;
      admin?: {
        getUserById?: (uid: string) => Promise<{ data: { user: any }; error: unknown }>;
        updateUserById?: (uid: string, attrs: Record<string, unknown>) => Promise<{ data: { user: any }; error: unknown }>;
      };
    };
  } | null;
  rooms?: Map<string, Room>;
  io?: Server | null;
  unregisterRoomNamespace?: (roomId: string) => void;
  emailServiceHealthFetcher?: (url: string) => Promise<{ ok: boolean; status: number; body: unknown }>;
}

export function createAdminRouter(options: AdminRouterOptions = {}): Router {
  const router = express.Router();
  const db = options.postgres !== undefined ? options.postgres : defaultPostgres;
  const sb = options.supabaseAdmin !== undefined ? options.supabaseAdmin : defaultSupabaseAdmin;
  const rooms = options.rooms ?? new Map<string, Room>();
  const io = options.io ?? null;

  const authDeps: AdminAuthDeps = {
    postgres: db,
    supabaseAdmin: sb,
  };

  const requirePerm = (perm?: AdminPermission) => createAdminPermissionMiddleware(perm, authDeps);

  const requireDb = (res: Response): Pick<Pool, "query"> | null => {
    if (!db) {
      res.status(503).json({ error: "Database unavailable" });
      return null;
    }
    return db;
  };

  // ============================================================================
  // 1. SESSION & IDENTITY
  // ============================================================================
  router.get("/api/admin/me", requirePerm(), (req: AuthedRequest, res: Response) => {
    const admin = req.admin!;
    res.json({
      userId: admin.userId,
      email: admin.email,
      displayName: admin.displayName || null,
      role: admin.role,
      permissions: admin.permissions,
    });
  });

  // ============================================================================
  // 2. OVERVIEW
  // ============================================================================
  router.get("/api/admin/overview", requirePerm("overview:read"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    try {
      const [
        usersRes,
        roomsRes,
        reportsRes,
        feedbackRes,
        emailsRes,
        announcementsRes,
        recentAuditRes,
        trendsRes,
      ] = await Promise.all([
        pool.query<{ total: number; verified: number; unverified: number; disabled_rooms: number }>(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE u.${getAuthSql().verifiedCol} IS NOT NULL)::int AS verified,
            COUNT(*) FILTER (WHERE u.${getAuthSql().verifiedCol} IS NULL)::int AS unverified,
            (SELECT COUNT(*)::int FROM public.account_room_limits WHERE enabled = false) AS disabled_rooms
          FROM ${getAuthSql().table} u
        `),
        pool.query<{ total: number; active: number; inactive: number; permanent: number; expired: number; ended: number; active_capacity: number }>(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'active')::int AS active,
            COUNT(*) FILTER (WHERE status = 'inactive')::int AS inactive,
            COUNT(*) FILTER (WHERE "isPermanent" = true)::int AS permanent,
            COUNT(*) FILTER (WHERE status = 'expired')::int AS expired,
            COUNT(*) FILTER (WHERE status = 'ended')::int AS ended,
            COALESCE(SUM(max_participants) FILTER (WHERE status = 'active'), 0)::int AS active_capacity
          FROM public.rooms
        `),
        pool.query<{ pending: number; investigating: number; total: number }>(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
            COUNT(*) FILTER (WHERE status = 'investigating')::int AS investigating
          FROM public.abuse_reports
        `),
        pool.query<{ total: number; new_count: number }>(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'new')::int AS new_count
          FROM public.feedback
        `),
        pool.query<{ pending: number; processing: number; sent: number; failed: number; suppressions: number }>(`
          SELECT
            COUNT(*) FILTER (WHERE UPPER(status) IN ('PENDING', 'RETRY'))::int AS pending,
            COUNT(*) FILTER (WHERE UPPER(status) = 'PROCESSING')::int AS processing,
            COUNT(*) FILTER (WHERE UPPER(status) = 'SENT')::int AS sent,
            COUNT(*) FILTER (WHERE UPPER(status) = 'FAILED')::int AS failed,
            (SELECT COUNT(*)::int FROM public.email_delivery_suppressions) AS suppressions
          FROM public.email_outbox
        `),
        pool.query<{ active: number; total: number }>(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE is_active = true)::int AS active
          FROM public.announcements
        `),
        pool.query(`
          SELECT id, actor_label, actor_role, action, target_type, target_id, created_at
          FROM public.admin_audit_logs
          ORDER BY created_at DESC
          LIMIT 8
        `),
        pool.query<{
          users_curr: number;
          users_prev: number;
          rooms_curr: number;
          rooms_prev: number;
          reports_curr: number;
          reports_prev: number;
          emails_failed_curr: number;
          emails_failed_prev: number;
        }>(`
          SELECT
            (SELECT COUNT(*)::int FROM ${getAuthSql().table} WHERE created_at >= clock_timestamp() - interval '7 days') AS users_curr,
            (SELECT COUNT(*)::int FROM ${getAuthSql().table} WHERE created_at >= clock_timestamp() - interval '14 days' AND created_at < clock_timestamp() - interval '7 days') AS users_prev,
            (SELECT COUNT(*)::int FROM public.rooms WHERE "creationTime" >= clock_timestamp() - interval '7 days') AS rooms_curr,
            (SELECT COUNT(*)::int FROM public.rooms WHERE "creationTime" >= clock_timestamp() - interval '14 days' AND "creationTime" < clock_timestamp() - interval '7 days') AS rooms_prev,
            (SELECT COUNT(*)::int FROM public.abuse_reports WHERE created_at >= clock_timestamp() - interval '7 days') AS reports_curr,
            (SELECT COUNT(*)::int FROM public.abuse_reports WHERE created_at >= clock_timestamp() - interval '14 days' AND created_at < clock_timestamp() - interval '7 days') AS reports_prev,
            (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'FAILED' AND created_at >= clock_timestamp() - interval '7 days') AS emails_failed_curr,
            (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'FAILED' AND created_at >= clock_timestamp() - interval '14 days' AND created_at < clock_timestamp() - interval '7 days') AS emails_failed_prev
        `),
      ]);

      const uniqueLiveRooms = Array.from(new Set(rooms.values()));
      const liveParticipants = uniqueLiveRooms.reduce(
        (sum, r) => sum + (Array.isArray(r.roster) ? r.roster.filter((p) => !p.isScreenShare).length : 0),
        0,
      );
      const t = trendsRes.rows[0] ?? {
        users_curr: 0,
        users_prev: 0,
        rooms_curr: 0,
        rooms_prev: 0,
        reports_curr: 0,
        reports_prev: 0,
        emails_failed_curr: 0,
        emails_failed_prev: 0,
      };
      const roomsRow = roomsRes.rows[0] ?? { total: 0, active: 0, inactive: 0, permanent: 0, expired: 0, ended: 0, active_capacity: 0 };

      res.json({
        generatedAt: new Date().toISOString(),
        users: usersRes.rows[0] ?? { total: 0, verified: 0, unverified: 0, disabled_rooms: 0 },
        rooms: {
          total: roomsRow.total,
          active: roomsRow.active,
          inactive: roomsRow.inactive,
          permanent: roomsRow.permanent,
          expired: roomsRow.expired,
          ended: roomsRow.ended,
          activeCapacity: roomsRow.active_capacity,
          liveInMemory: uniqueLiveRooms.length,
          liveParticipants,
        },
        trends: {
          windowDays: 7,
          users: {
            current: t.users_curr,
            previous: t.users_prev,
            changePct: computePctChange(t.users_curr, t.users_prev),
          },
          rooms: {
            current: t.rooms_curr,
            previous: t.rooms_prev,
            changePct: computePctChange(t.rooms_curr, t.rooms_prev),
          },
          reports: {
            current: t.reports_curr,
            previous: t.reports_prev,
            changePct: computePctChange(t.reports_curr, t.reports_prev),
          },
          emailsFailed: {
            current: t.emails_failed_curr,
            previous: t.emails_failed_prev,
            changePct: computePctChange(t.emails_failed_curr, t.emails_failed_prev),
          },
        },
        moderation: {
          reports: reportsRes.rows[0] ?? { total: 0, pending: 0, investigating: 0 },
          feedback: feedbackRes.rows[0] ?? { total: 0, new_count: 0 },
        },
        emails: emailsRes.rows[0] ?? { pending: 0, processing: 0, sent: 0, failed: 0, suppressions: 0 },
        announcements: announcementsRes.rows[0] ?? { total: 0, active: 0 },
        services: {
          database: "healthy",
          redisCore: coreRedis.client?.status || "disconnected",
          redisEdge: edgeRedis.client?.status || "disconnected",
          redisMetrics: metricsRedis.client?.status || "disconnected",
          emailServiceConfigured: Boolean(config.EMAIL_SERVICE_URL && config.EMAIL_SERVICE_API_SECRET),
          turnMode: config.TURN_HOST && config.TURN_SHARED_SECRET ? "relay" : "stun_only",
        },
        recentAudit: recentAuditRes.rows,
      });
    } catch (err) {
      console.error("[Admin] Overview query error:", err);
      res.status(500).json({ error: "Failed to load overview metrics" });
    }
  });

  // ============================================================================
  // 2B. ANALYTICS (REAL POSTGRESQL ROLLUPS — NO MOCK DATA)
  // ============================================================================
  router.get("/api/admin/analytics", requirePerm("overview:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const rawDays = Number(req.query.days);
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(7, Math.floor(rawDays))) : 30;

    try {
      const [
        signupsSeriesRes,
        roomsSeriesRes,
        messagesSeriesRes,
        roomsByStatusRes,
        roomsByPolicyRes,
        reportsByStatusRes,
        feedbackSummaryRes,
        emailsByStatusRes,
        plansDistRes,
        summaryRes,
        topHostsRes,
        prevWindowRes,
      ] = await Promise.all([
        pool.query<{ day: string; count: number }>(
          `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COUNT(u.id)::int AS count
           FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d(day)
           LEFT JOIN ${getAuthSql().table} u ON u.created_at::date = d.day::date
           GROUP BY d.day ORDER BY d.day ASC`,
          [days],
        ),
        pool.query<{ day: string; count: number }>(
          `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COUNT(r."roomId")::int AS count
           FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d(day)
           LEFT JOIN public.rooms r ON r."creationTime"::date = d.day::date
           GROUP BY d.day ORDER BY d.day ASC`,
          [days],
        ),
        pool.query<{ day: string; count: number }>(
          `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COUNT(m.id)::int AS count
           FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d(day)
           LEFT JOIN public.room_messages m ON m.created_at::date = d.day::date
           GROUP BY d.day ORDER BY d.day ASC`,
          [days],
        ),
        pool.query<{ status: string; count: number }>(
          `SELECT status, COUNT(*)::int AS count FROM public.rooms GROUP BY status ORDER BY count DESC`,
        ),
        pool.query<{ policy: string; count: number }>(
          `SELECT COALESCE(access_policy, 'passcode') AS policy, COUNT(*)::int AS count FROM public.rooms GROUP BY 1 ORDER BY count DESC`,
        ),
        pool.query<{ status: string; count: number }>(
          `SELECT status, COUNT(*)::int AS count FROM public.abuse_reports GROUP BY status ORDER BY count DESC`,
        ),
        pool.query<{ total: number; avg_rating: string | null; new_count: number; actioned_count: number }>(
          `SELECT
             COUNT(*)::int AS total,
             ROUND(AVG(rating)::numeric, 2)::text AS avg_rating,
             COUNT(*) FILTER (WHERE status = 'new')::int AS new_count,
             COUNT(*) FILTER (WHERE status = 'actioned')::int AS actioned_count
           FROM public.feedback`,
        ),
        pool.query<{ status: string; count: number }>(
          `SELECT UPPER(status) AS status, COUNT(*)::int AS count FROM public.email_outbox GROUP BY 1 ORDER BY count DESC`,
        ),
        pool.query<{ plan_id: string; count: number }>(
          `SELECT plan_id, COUNT(*)::int AS count FROM public.account_room_limits GROUP BY plan_id ORDER BY count DESC`,
        ),
        pool.query<{
          total_users: number;
          verified_users: number;
          total_rooms: number;
          active_rooms: number;
          permanent_rooms: number;
          total_messages: number;
          total_bans: number;
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM ${getAuthSql().table}) AS total_users,
             (SELECT COUNT(*)::int FROM ${getAuthSql().table} WHERE ${getAuthSql().verifiedCol} IS NOT NULL) AS verified_users,
             (SELECT COUNT(*)::int FROM public.rooms) AS total_rooms,
             (SELECT COUNT(*)::int FROM public.rooms WHERE status = 'active') AS active_rooms,
             (SELECT COUNT(*)::int FROM public.rooms WHERE "isPermanent" = true) AS permanent_rooms,
             (SELECT COUNT(*)::int FROM public.room_messages) AS total_messages,
             (SELECT COUNT(*)::int FROM public.room_bans) AS total_bans`,
        ),
        pool.query<{ owner_id: string; label: string; room_count: number; active_count: number }>(
          `SELECT
             r.owner_id,
             COALESCE(NULLIF(p.display_name, ''), NULLIF(p.username, ''), 'Member') AS label,
             COUNT(*)::int AS room_count,
             COUNT(*) FILTER (WHERE r.status = 'active')::int AS active_count
           FROM public.rooms r
           LEFT JOIN public.profiles p ON p.id = r.owner_id
           WHERE r.owner_id IS NOT NULL
           GROUP BY r.owner_id, p.display_name, p.username
           ORDER BY room_count DESC, active_count DESC
           LIMIT 5`,
        ),
        pool.query<{
          signups_curr: number;
          signups_prev: number;
          rooms_curr: number;
          rooms_prev: number;
          messages_curr: number;
          messages_prev: number;
          email_sent_curr: number;
          email_failed_curr: number;
          email_sent_prev: number;
          email_failed_prev: number;
          rating_curr: string | null;
          rating_prev: string | null;
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM ${getAuthSql().table} WHERE created_at::date >= current_date - ($1::int - 1)) AS signups_curr,
             (SELECT COUNT(*)::int FROM ${getAuthSql().table} WHERE created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS signups_prev,
             (SELECT COUNT(*)::int FROM public.rooms WHERE "creationTime"::date >= current_date - ($1::int - 1)) AS rooms_curr,
             (SELECT COUNT(*)::int FROM public.rooms WHERE "creationTime"::date >= current_date - ($1::int * 2 - 1) AND "creationTime"::date < current_date - ($1::int - 1)) AS rooms_prev,
             (SELECT COUNT(*)::int FROM public.room_messages WHERE created_at::date >= current_date - ($1::int - 1)) AS messages_curr,
             (SELECT COUNT(*)::int FROM public.room_messages WHERE created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS messages_prev,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'SENT' AND created_at::date >= current_date - ($1::int - 1)) AS email_sent_curr,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'FAILED' AND created_at::date >= current_date - ($1::int - 1)) AS email_failed_curr,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'SENT' AND created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS email_sent_prev,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'FAILED' AND created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS email_failed_prev,
             (SELECT ROUND(AVG(rating)::numeric, 2)::text FROM public.feedback WHERE rating IS NOT NULL AND created_at::date >= current_date - ($1::int - 1)) AS rating_curr,
             (SELECT ROUND(AVG(rating)::numeric, 2)::text FROM public.feedback WHERE rating IS NOT NULL AND created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS rating_prev`,
          [days],
        ),
      ]);

      const emailMap = new Map(emailsByStatusRes.rows.map((r) => [r.status, r.count]));
      const sent = emailMap.get("SENT") || 0;
      const failed = emailMap.get("FAILED") || 0;
      const emailDeliveryRate = sent + failed > 0 ? Math.round((sent / (sent + failed)) * 1000) / 10 : null;
      const sum = summaryRes.rows[0] ?? {
        total_users: 0,
        verified_users: 0,
        total_rooms: 0,
        active_rooms: 0,
        permanent_rooms: 0,
        total_messages: 0,
        total_bans: 0,
      };
      const verificationRate = sum.total_users > 0
        ? Math.round((sum.verified_users / sum.total_users) * 1000) / 10
        : null;
      const pw = prevWindowRes.rows[0];
      const currEmailRate = pw && pw.email_sent_curr + pw.email_failed_curr > 0
        ? Math.round((pw.email_sent_curr / (pw.email_sent_curr + pw.email_failed_curr)) * 1000) / 10
        : null;
      const prevEmailRate = pw && pw.email_sent_prev + pw.email_failed_prev > 0
        ? Math.round((pw.email_sent_prev / (pw.email_sent_prev + pw.email_failed_prev)) * 1000) / 10
        : null;
      const emailRateChangePts = currEmailRate !== null && prevEmailRate !== null
        ? Math.round((currEmailRate - prevEmailRate) * 10) / 10
        : null;
      const ratingCurrNum = pw?.rating_curr ? Number(pw.rating_curr) : null;
      const ratingPrevNum = pw?.rating_prev ? Number(pw.rating_prev) : null;

      res.json({
        generatedAt: new Date().toISOString(),
        windowDays: days,
        summary: {
          totalUsers: sum.total_users,
          verifiedUsers: sum.verified_users,
          verificationRate,
          totalRooms: sum.total_rooms,
          activeRooms: sum.active_rooms,
          permanentRooms: sum.permanent_rooms,
          totalMessages: sum.total_messages,
          totalBans: sum.total_bans,
        },
        series: {
          signups: signupsSeriesRes.rows,
          roomsCreated: roomsSeriesRes.rows,
          messagesSent: messagesSeriesRes.rows,
        },
        trends: {
          signups: {
            current: pw?.signups_curr ?? 0,
            previous: pw?.signups_prev ?? 0,
            changePct: pw ? computePctChange(pw.signups_curr, pw.signups_prev) : null,
          },
          roomsCreated: {
            current: pw?.rooms_curr ?? 0,
            previous: pw?.rooms_prev ?? 0,
            changePct: pw ? computePctChange(pw.rooms_curr, pw.rooms_prev) : null,
          },
          messagesSent: {
            current: pw?.messages_curr ?? 0,
            previous: pw?.messages_prev ?? 0,
            changePct: pw ? computePctChange(pw.messages_curr, pw.messages_prev) : null,
          },
          emailDeliveryRate: {
            current: currEmailRate,
            previous: prevEmailRate,
            changePts: emailRateChangePts,
          },
          feedbackAvgRating: {
            current: ratingCurrNum,
            previous: ratingPrevNum,
            changePct: ratingCurrNum !== null && ratingPrevNum !== null
              ? computePctChange(ratingCurrNum, ratingPrevNum)
              : null,
          },
        },
        breakdowns: {
          roomsByStatus: roomsByStatusRes.rows,
          roomsByPolicy: roomsByPolicyRes.rows,
          reportsByStatus: reportsByStatusRes.rows,
          emailsByStatus: emailsByStatusRes.rows,
          plans: plansDistRes.rows,
          topHosts: topHostsRes.rows.map((h) => ({
            ownerId: h.owner_id,
            label: h.label,
            roomCount: h.room_count,
            activeCount: h.active_count,
          })),
        },
        feedback: {
          total: feedbackSummaryRes.rows[0]?.total ?? 0,
          avgRating: feedbackSummaryRes.rows[0]?.avg_rating ? Number(feedbackSummaryRes.rows[0].avg_rating) : null,
          newCount: feedbackSummaryRes.rows[0]?.new_count ?? 0,
          actionedCount: feedbackSummaryRes.rows[0]?.actioned_count ?? 0,
        },
        emailDeliveryRate,
      });
    } catch (err) {
      console.error("[Admin] Analytics query error:", err);
      res.status(500).json({ error: "Failed to load analytics data" });
    }
  });

  // ============================================================================
  // 3. USER MANAGEMENT
  // ============================================================================
  router.get("/api/admin/users", requirePerm("users:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    const { page, limit, offset } = parsePagination(req.query);
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const verifiedParam = typeof req.query.verified === "string" ? req.query.verified : "";
    const verifiedFilter = verifiedParam === "true" ? true : verifiedParam === "false" ? false : null;
    const likePattern = search ? `%${search}%` : null;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM ${getAuthSql().table} u
         LEFT JOIN public.profiles p ON p.id = u.id
         WHERE ($1::text IS NULL
                OR lower(u.email) LIKE lower($1)
                OR lower(COALESCE(p.username, '')) LIKE lower($1)
                OR lower(COALESCE(p.display_name, '')) LIKE lower($1)
                OR u.id::text = $2)
           AND ($3::boolean IS NULL OR (u.${getAuthSql().verifiedCol} IS NOT NULL) = $3)`,
        [likePattern, search || null, verifiedFilter],
      );
      const total = Number(countRes.rows[0]?.total) || 0;

      const itemsRes = await pool.query(
        `SELECT
           u.id,
           u.email,
           u.${getAuthSql().verifiedCol} AS email_confirmed_at,
           u.created_at,
           u.last_sign_in_at,
           u.${getAuthSql().bannedCol} AS banned_until,
           (${getAuthSql().isCustom ? `u.${getAuthSql().bannedCol} IS NOT NULL` : `(u.${getAuthSql().bannedCol} IS NOT NULL AND u.${getAuthSql().bannedCol} > clock_timestamp())`}) AS suspended,
           p.username,
           p.display_name,
           p.avatar_url,
           p.terms_agreed_at,
           arl.plan_id,
           COALESCE(arl.enabled, true) AS rooms_enabled,
           COALESCE(aru.total_rooms, 0) AS total_rooms,
           COALESCE(aru.permanent_rooms, 0) AS permanent_rooms,
           am.role AS admin_role
         FROM ${getAuthSql().table} u
         LEFT JOIN public.profiles p ON p.id = u.id
         LEFT JOIN public.account_room_limits arl ON arl.account_id = u.id
         LEFT JOIN public.account_room_usage aru ON aru.account_id = u.id
         LEFT JOIN public.admin_members am ON am.user_id = u.id AND am.revoked_at IS NULL
         WHERE ($1::text IS NULL
                OR lower(u.email) LIKE lower($1)
                OR lower(COALESCE(p.username, '')) LIKE lower($1)
                OR lower(COALESCE(p.display_name, '')) LIKE lower($1)
                OR u.id::text = $2)
           AND ($3::boolean IS NULL OR (u.${getAuthSql().verifiedCol} IS NOT NULL) = $3)
         ORDER BY u.created_at DESC
         LIMIT $4 OFFSET $5`,
        [likePattern, search || null, verifiedFilter, limit, offset],
      );

      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Users list error:", err);
      res.status(500).json({ error: "Failed to list users" });
    }
  });

  router.get("/api/admin/users/:id", requirePerm("users:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid user ID format" });
      return;
    }

    try {
      const userRes = await pool.query(
        `SELECT
           u.id, u.email, u.${getAuthSql().verifiedCol} AS email_confirmed_at, u.created_at, u.last_sign_in_at, u.${getAuthSql().bannedCol} AS banned_until,
           (${getAuthSql().isCustom ? `u.${getAuthSql().bannedCol} IS NOT NULL` : `(u.${getAuthSql().bannedCol} IS NOT NULL AND u.${getAuthSql().bannedCol} > clock_timestamp())`}) AS suspended,
           ${getAuthSql().providerExpr} AS auth_provider,
           p.username, p.display_name, p.avatar_url, p.terms_agreed_at,
           arl.plan_id, COALESCE(arl.enabled, true) AS rooms_enabled,
           arl.override_total_rooms, arl.override_watch_rooms, arl.override_permanent_rooms,
           arl.override_participant_capacity, arl.override_room_duration_hours,
           COALESCE(aru.total_rooms, 0) AS total_rooms,
           COALESCE(aru.watch_rooms, 0) AS watch_rooms,
           COALESCE(aru.permanent_rooms, 0) AS permanent_rooms,
           am.role AS admin_role
         FROM ${getAuthSql().table} u
         LEFT JOIN public.profiles p ON p.id = u.id
         LEFT JOIN public.account_room_limits arl ON arl.account_id = u.id
         LEFT JOIN public.account_room_usage aru ON aru.account_id = u.id
         LEFT JOIN public.admin_members am ON am.user_id = u.id AND am.revoked_at IS NULL
         WHERE u.id = $1::uuid
         LIMIT 1`,
        [id],
      );
      if (userRes.rows.length === 0) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      const [roomsRes, reportsRes, bansRes] = await Promise.all([
        pool.query(
          `SELECT "roomId", joining_id, "roomTitle", status, "isPermanent", access_policy, "creationTime", "expiresAt"
           FROM public.rooms WHERE owner_id = $1::uuid ORDER BY "creationTime" DESC LIMIT 20`,
          [id],
        ),
        pool.query(
          `SELECT id, category, reason, status, target_room_id, created_at
           FROM public.abuse_reports WHERE target_user_id = $1::uuid ORDER BY created_at DESC LIMIT 20`,
          [id],
        ),
        pool.query(
          `SELECT id, "roomId", reason, banned_by, created_at
           FROM public.room_bans WHERE user_id = $1::uuid ORDER BY created_at DESC LIMIT 20`,
          [id],
        ),
      ]);

      res.json({
        user: userRes.rows[0],
        rooms: roomsRes.rows,
        reportsAgainst: reportsRes.rows,
        roomBans: bansRes.rows,
      });
    } catch (err) {
      console.error("[Admin] User detail error:", err);
      res.status(500).json({ error: "Failed to load user details" });
    }
  });

  router.patch("/api/admin/users/:id/access", requirePerm("users:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid user ID format" });
      return;
    }
    const { enabled, reason } = req.body || {};
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({ error: "A reason (min 3 characters) is required" });
      return;
    }

    try {
      const beforeRes = await pool.query(
        `SELECT account_id, enabled, plan_id FROM public.account_room_limits WHERE account_id = $1::uuid LIMIT 1`,
        [id],
      );
      if (beforeRes.rows.length === 0) {
        res.status(404).json({ error: "Account entitlement record not found" });
        return;
      }

      const updateRes = await pool.query(
        `UPDATE public.account_room_limits
         SET enabled = $1, updated_at = clock_timestamp()
         WHERE account_id = $2::uuid
         RETURNING account_id, enabled, plan_id, updated_at`,
        [enabled, id],
      );

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: enabled ? "user.rooms_enabled" : "user.rooms_disabled",
        targetType: "user",
        targetId: id,
        beforeState: beforeRes.rows[0],
        afterState: updateRes.rows[0],
        reason: cleanReason,
        req,
      });

      res.json({ success: true, entitlement: updateRes.rows[0] });
    } catch (err) {
      console.error("[Admin] User access update error:", err);
      res.status(500).json({ error: "Failed to update user access" });
    }
  });

  router.post("/api/admin/users/:id/suspension", requirePerm("users:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid user ID format" });
      return;
    }
    if (id === req.admin!.userId) {
      res.status(400).json({ error: "Administrators cannot suspend their own account" });
      return;
    }
    const { suspended, reason, durationHours } = req.body || {};
    if (typeof suspended !== "boolean") {
      res.status(400).json({ error: "suspended must be a boolean" });
      return;
    }
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({ error: "A reason (min 3 characters) is required" });
      return;
    }
    if (!getAuthSql().isCustom && !sb?.auth?.admin?.updateUserById) {
      res.status(503).json({ error: "Auth administration client unavailable" });
      return;
    }

    try {
      const targetAdminRes = await pool.query<{ role: string }>(
        `SELECT role FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL`,
        [id],
      );
      if (targetAdminRes.rows.length > 0 && req.admin!.role !== "super_admin") {
        res.status(403).json({ error: "Only super_admin can suspend another administrator" });
        return;
      }

      if (getAuthSql().isCustom) {
        const authRepo = createAuthRepository(pool as Pool);
        if (suspended) {
          await authRepo.disableUserAndRevokeSessions(id, cleanReason);
        } else {
          await authRepo.enableUser(id);
        }
        await recordAdminAuditLog(pool, {
          actor: req.admin!,
          action: suspended ? "user.suspended" : "user.unsuspended",
          targetType: "user",
          targetId: id,
          afterState: { suspended },
          reason: cleanReason,
          req,
        });
        res.json({ success: true, suspended, bannedUntil: null });
        return;
      }

      let banDuration = "none";
      if (suspended) {
        if (durationHours === undefined || durationHours === null || durationHours === 0) {
          banDuration = "876000h"; // ~100 years indefinite suspension supported by Supabase Auth
        } else {
          const hrs = Number(durationHours);
          if (!Number.isInteger(hrs) || hrs < 1 || hrs > 8760) {
            res.status(400).json({ error: "durationHours must be an integer between 1 and 8760" });
            return;
          }
          banDuration = `${hrs}h`;
        }
      }

      const { data, error } = await sb.auth.admin.updateUserById(id, { ban_duration: banDuration });
      if (error) {
        res.status(502).json({ error: "Failed to update auth suspension status" });
        return;
      }

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: suspended ? "user.suspended" : "user.unsuspended",
        targetType: "user",
        targetId: id,
        afterState: { suspended, banDuration, bannedUntil: data?.user?.banned_until ?? null },
        reason: cleanReason,
        req,
      });

      res.json({ success: true, suspended, bannedUntil: data?.user?.banned_until ?? null });
    } catch (err) {
      console.error("[Admin] User suspension error:", err);
      res.status(500).json({ error: "Failed to update suspension state" });
    }
  });

  // ============================================================================
  // 4. ROOM MANAGEMENT
  // ============================================================================
  router.get("/api/admin/rooms", requirePerm("rooms:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    const { page, limit, offset } = parsePagination(req.query);
    const status = typeof req.query.status === "string" && ["active", "inactive", "scheduled", "ended", "expired"].includes(req.query.status)
      ? req.query.status
      : null;
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const likePattern = search ? `%${search}%` : null;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM public.rooms r
         WHERE ($1::text IS NULL OR r.status = $1)
           AND ($2::text IS NULL
                OR lower(COALESCE(r."roomTitle", '')) LIKE lower($2)
                OR r."roomId"::text = $3
                OR r.joining_id = $3)`,
        [status, likePattern, search || null],
      );
      const total = Number(countRes.rows[0]?.total) || 0;

      const itemsRes = await pool.query(
        `SELECT
           r."roomId", r.joining_id, r."roomTitle", r.status, r."isPermanent",
           r.access_policy, r."isChatDisabled", r.participants_locked, r.max_participants,
           r.owner_id, p.username AS owner_username, p.display_name AS owner_display_name,
           r."creationTime", r."lastUpdateTime", r."expiresAt", r."endedAt"
         FROM public.rooms r
         LEFT JOIN public.profiles p ON p.id = r.owner_id
         WHERE ($1::text IS NULL OR r.status = $1)
           AND ($2::text IS NULL
                OR lower(COALESCE(r."roomTitle", '')) LIKE lower($2)
                OR r."roomId"::text = $3
                OR r.joining_id = $3)
         ORDER BY (CASE WHEN r.status = 'active' THEN 0 ELSE 1 END), r."lastUpdateTime" DESC NULLS LAST
         LIMIT $4 OFFSET $5`,
        [status, likePattern, search || null, limit, offset],
      );

      const items = itemsRes.rows.map((row) => {
        const live = rooms.get(row.roomId) || (row.joining_id ? rooms.get(row.joining_id) : undefined);
        const liveParticipants = live && Array.isArray(live.roster)
          ? live.roster.filter((u) => !u.isScreenShare).length
          : 0;
        return {
          ...row,
          liveInMemory: Boolean(live),
          liveParticipants,
        };
      });

      res.json({
        items,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Rooms list error:", err);
      res.status(500).json({ error: "Failed to list rooms" });
    }
  });

  router.get("/api/admin/rooms/:id", requirePerm("rooms:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid room ID format" });
      return;
    }

    try {
      const roomRes = await pool.query(
        `SELECT
           r."roomId", r.joining_id, r."roomTitle", r."roomDescription", r.status,
           r."isPermanent", r.access_policy, r."isChatDisabled", r.participants_locked,
           r.max_participants, r.owner_id, p.username AS owner_username,
           p.display_name AS owner_display_name, u.email AS owner_email,
           r."creationTime", r."lastUpdateTime", r."startedAt", r."expiresAt", r."endedAt"
         FROM public.rooms r
         LEFT JOIN public.profiles p ON p.id = r.owner_id
         LEFT JOIN ${getAuthSql().table} u ON u.id = r.owner_id
         WHERE r."roomId" = $1::uuid
         LIMIT 1`,
        [id],
      );
      if (roomRes.rows.length === 0) {
        res.status(404).json({ error: "Room not found" });
        return;
      }

      const [admissionsRes, bansRes, eventsRes] = await Promise.all([
        pool.query(
          `SELECT a.id, a.user_id, p.username, p.display_name, a.admission_method, a.admitted_at, a.revoked_at, a.revoked_reason
           FROM public.room_admissions a
           LEFT JOIN public.profiles p ON p.id = a.user_id
           WHERE a."roomId" = $1::uuid
           ORDER BY a.admitted_at DESC LIMIT 50`,
          [id],
        ),
        pool.query(
          `SELECT b.id, b.user_id, b.client_identity, p.username, b.banned_by, b.reason, b.created_at
           FROM public.room_bans b
           LEFT JOIN public.profiles p ON p.id = b.user_id
           WHERE b."roomId" = $1::uuid
           ORDER BY b.created_at DESC LIMIT 50`,
          [id],
        ),
        pool.query(
          `SELECT id, actor, event, "previousStatus", "newStatus", reason, timestamp
           FROM public.room_lifecycle_events
           WHERE "roomId" = $1::uuid
           ORDER BY timestamp DESC LIMIT 50`,
          [id],
        ),
      ]);

      const row = roomRes.rows[0];
      const live = rooms.get(row.roomId) || (row.joining_id ? rooms.get(row.joining_id) : undefined);

      res.json({
        room: {
          ...row,
          liveInMemory: Boolean(live),
          liveRoster: live && Array.isArray(live.roster)
            ? live.roster.filter((u) => !u.isScreenShare).map((u) => ({ id: u.id, name: u.name }))
            : [],
        },
        admissions: admissionsRes.rows,
        bans: bansRes.rows,
        lifecycleEvents: eventsRes.rows,
      });
    } catch (err) {
      console.error("[Admin] Room detail error:", err);
      res.status(500).json({ error: "Failed to load room details" });
    }
  });

  router.post("/api/admin/rooms/:id/end", requirePerm("rooms:moderate"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid room ID format" });
      return;
    }
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (reason.length < 3) {
      res.status(400).json({ error: "A reason (min 3 characters) is required" });
      return;
    }

    try {
      const roomRes = await pool.query<{ roomId: string; owner_id: string; status: string; isPermanent: boolean; joining_id: string | null }>(
        `SELECT "roomId", owner_id, status, "isPermanent", joining_id FROM public.rooms WHERE "roomId" = $1::uuid LIMIT 1`,
        [id],
      );
      if (roomRes.rows.length === 0) {
        res.status(404).json({ error: "Room not found" });
        return;
      }
      const roomRow = roomRes.rows[0];
      if (roomRow.status !== "active" && roomRow.status !== "scheduled") {
        res.status(409).json({ error: `Room cannot be ended from status '${roomRow.status}'` });
        return;
      }

      const endRes = await pool.query(
        `SELECT public.end_room_authoritative($1::uuid, $2::text, 'admin') AS result`,
        [roomRow.owner_id, roomRow.roomId],
      );
      const outcome = endRes.rows[0]?.result || {};
      const newStatus = outcome.status === "inactive" ? "inactive" : "ended";

      if (!roomRow.isPermanent) {
        await pool.query(
          `UPDATE public.room_admissions
           SET revoked_at = clock_timestamp()
           WHERE "roomId" = $1::uuid AND revoked_at IS NULL`,
          [roomRow.roomId],
        ).catch((revErr) => {
          console.error("[Admin] Failed to revoke room_admissions on room end:", revErr);
        });
      }

      const memRoom = rooms.get(roomRow.roomId) || (roomRow.joining_id ? rooms.get(roomRow.joining_id) : undefined);
      if (memRoom) {
        memRoom.status = newStatus;
        const emit = (event: string, payload: unknown) => {
          if (typeof memRoom.emitToRoom === "function") {
            memRoom.emitToRoom(event, payload);
          } else if (io) {
            io.of(memRoom.roomId).emit(event, payload);
          }
        };
        emit("SIGNAL:terminateAndExit", {
          roomId: roomRow.roomId,
          reason: roomRow.isPermanent ? "host_stopped_permanent" : "host_ended_temporary",
          isPermanent: Boolean(roomRow.isPermanent),
        });
        emit("ROOM_SESSION_STOPPED", {
          roomId: roomRow.roomId,
          status: newStatus,
          isPermanent: Boolean(roomRow.isPermanent),
        });
        setTimeout(() => {
          try {
            memRoom.disconnectAllSockets();
          } catch {
            // ignore
          }
        }, 100);
      }

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "room.ended",
        targetType: "room",
        targetId: roomRow.roomId,
        beforeState: { status: roomRow.status },
        afterState: { status: newStatus },
        reason,
        req,
      });

      res.json({ success: true, roomId: roomRow.roomId, status: newStatus });
    } catch (err) {
      console.error("[Admin] Room end error:", err);
      res.status(500).json({ error: "Failed to end room" });
    }
  });

  router.patch("/api/admin/rooms/:id/chat", requirePerm("rooms:moderate"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid room ID format" });
      return;
    }
    const { isChatDisabled, reason } = req.body || {};
    if (typeof isChatDisabled !== "boolean") {
      res.status(400).json({ error: "isChatDisabled must be a boolean" });
      return;
    }
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({ error: "A reason (min 3 characters) is required" });
      return;
    }

    try {
      const beforeRes = await pool.query(
        `SELECT "roomId", "isChatDisabled", joining_id FROM public.rooms WHERE "roomId" = $1::uuid LIMIT 1`,
        [id],
      );
      if (beforeRes.rows.length === 0) {
        res.status(404).json({ error: "Room not found" });
        return;
      }
      const updateRes = await pool.query(
        `UPDATE public.rooms SET "isChatDisabled" = $1, "lastUpdateTime" = clock_timestamp()
         WHERE "roomId" = $2::uuid RETURNING "roomId", "isChatDisabled"`,
        [isChatDisabled, id],
      );

      const memRoom = rooms.get(id) || (beforeRes.rows[0].joining_id ? rooms.get(beforeRes.rows[0].joining_id) : undefined);
      if (memRoom) {
        memRoom.isChatDisabled = isChatDisabled;
        const payload = {
          roomId: id,
          isChatDisabled,
        };
        if (typeof memRoom.emitToRoom === "function") {
          memRoom.emitToRoom("REC:chatDisabled", payload);
          memRoom.emitToRoom("REC:getRoomState", { isChatDisabled });
        } else if (io) {
          io.of(memRoom.roomId).emit("REC:chatDisabled", payload);
          io.of(memRoom.roomId).emit("REC:getRoomState", { isChatDisabled });
        }
      }

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: isChatDisabled ? "room.chat_disabled" : "room.chat_enabled",
        targetType: "room",
        targetId: id,
        beforeState: { isChatDisabled: beforeRes.rows[0].isChatDisabled },
        afterState: { isChatDisabled },
        reason: cleanReason,
        req,
      });

      res.json({ success: true, room: updateRes.rows[0] });
    } catch (err) {
      console.error("[Admin] Room chat toggle error:", err);
      res.status(500).json({ error: "Failed to update room chat state" });
    }
  });

  // ============================================================================
  // 5. MODERATION (ABUSE REPORTS & ROOM BANS; FEEDBACK REUSES operatorRouter)
  // ============================================================================
  const REPORT_CATEGORIES = ["harassment", "spam", "hate_speech", "inappropriate_content", "copyright", "other"] as const;
  const REPORT_PRIORITIES = ["high", "medium", "low"] as const;
  const PRIORITY_SQL = `CASE
    WHEN ar.category IN ('hate_speech', 'inappropriate_content', 'harassment') THEN 'high'
    WHEN ar.category IN ('spam', 'copyright') THEN 'medium'
    ELSE 'low'
  END`;

  router.get("/api/admin/moderation/summary", requirePerm("moderation:read"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    try {
      const [reportsRes, restrictionsRes, countsRes] = await Promise.all([
        pool.query<{
          open_reports: number;
          open_today: number;
          in_review: number;
          resolved_7d: number;
          resolved_prev_7d: number;
          total_reports: number;
        }>(`
          SELECT
            COUNT(*) FILTER (WHERE status = 'pending')::int AS open_reports,
            COUNT(*) FILTER (WHERE status = 'pending' AND created_at::date = current_date)::int AS open_today,
            COUNT(*) FILTER (WHERE status = 'investigating')::int AS in_review,
            COUNT(*) FILTER (WHERE status IN ('resolved', 'dismissed') AND resolved_at >= clock_timestamp() - interval '7 days')::int AS resolved_7d,
            COUNT(*) FILTER (WHERE status IN ('resolved', 'dismissed') AND resolved_at >= clock_timestamp() - interval '14 days' AND resolved_at < clock_timestamp() - interval '7 days')::int AS resolved_prev_7d,
            COUNT(*)::int AS total_reports
          FROM public.abuse_reports
        `),
        pool.query<{ bans_count: number; restricted_users: number }>(`
          SELECT
            (SELECT COUNT(*)::int FROM public.room_bans) AS bans_count,
            (SELECT COUNT(*)::int FROM public.account_room_limits WHERE enabled = false) AS restricted_users
        `),
        pool.query<{ feedback_count: number }>(`
          SELECT COUNT(*)::int AS feedback_count FROM public.feedback
        `),
      ]);
      const r = reportsRes.rows[0] ?? {
        open_reports: 0,
        open_today: 0,
        in_review: 0,
        resolved_7d: 0,
        resolved_prev_7d: 0,
        total_reports: 0,
      };
      const rest = restrictionsRes.rows[0] ?? { bans_count: 0, restricted_users: 0 };
      res.json({
        openReports: r.open_reports,
        openToday: r.open_today,
        inReview: r.in_review,
        resolved7d: r.resolved_7d,
        resolvedPrev7d: r.resolved_prev_7d,
        resolvedChangePct: computePctChange(r.resolved_7d, r.resolved_prev_7d),
        activeRestrictions: rest.bans_count + rest.restricted_users,
        bansCount: rest.bans_count,
        restrictedUsers: rest.restricted_users,
        totalReports: r.total_reports,
        feedbackCount: countsRes.rows[0]?.feedback_count ?? 0,
      });
    } catch (err) {
      console.error("[Admin] Moderation summary error:", err);
      res.status(500).json({ error: "Failed to load moderation summary" });
    }
  });

  router.get("/api/admin/moderation/reports", requirePerm("moderation:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query);
    const status = typeof req.query.status === "string" && (REPORT_STATUSES as readonly string[]).includes(req.query.status)
      ? req.query.status
      : null;
    const category = typeof req.query.category === "string" && (REPORT_CATEGORIES as readonly string[]).includes(req.query.category)
      ? req.query.category
      : null;
    const priority = typeof req.query.priority === "string" && (REPORT_PRIORITIES as readonly string[]).includes(req.query.priority)
      ? req.query.priority
      : null;
    const rawDays = Number(req.query.days);
    const days = Number.isFinite(rawDays) && rawDays >= 1 ? Math.min(365, Math.floor(rawDays)) : null;
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const likePattern = search ? `%${search}%` : null;

    const whereSql = `
      ($1::text IS NULL OR ar.status = $1)
      AND ($2::text IS NULL OR ar.category = $2)
      AND ($3::text IS NULL OR (${PRIORITY_SQL}) = $3)
      AND ($4::int IS NULL OR ar.created_at >= clock_timestamp() - make_interval(days => $4::int))
      AND (
        $5::text IS NULL
        OR ar.reason ILIKE $5
        OR ar.id::text ILIKE $5
        OR COALESCE(rp.username, '') ILIKE $5
        OR COALESCE(rp.display_name, '') ILIKE $5
        OR COALESCE(tp.username, '') ILIKE $5
        OR COALESCE(tp.display_name, '') ILIKE $5
        OR COALESCE(ar.target_room_id, '') ILIKE $5
        OR COALESCE(rm."roomTitle", '') ILIKE $5
      )
    `;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM public.abuse_reports ar
         LEFT JOIN public.profiles rp ON rp.id = ar.reporter_user_id
         LEFT JOIN public.profiles tp ON tp.id = ar.target_user_id
         LEFT JOIN public.rooms rm ON rm."roomId"::text = ar.target_room_id
         WHERE ${whereSql}`,
        [status, category, priority, days, likePattern],
      );
      const total = Number(countRes.rows[0]?.total) || 0;

      const itemsRes = await pool.query(
        `SELECT
           ar.id,
           ar.reporter_user_id,
           rp.username AS reporter_username,
           rp.display_name AS reporter_display_name,
           ar.target_user_id,
           tp.username AS target_username,
           tp.display_name AS target_display_name,
           ar.target_room_id,
           rm."roomTitle" AS target_room_title,
           rm.status AS target_room_status,
           ar.category,
           (${PRIORITY_SQL}) AS priority,
           ar.reason,
           ar.context,
           ar.status,
           ar.created_at,
           ar.resolved_at,
           ar.resolved_by
         FROM public.abuse_reports ar
         LEFT JOIN public.profiles rp ON rp.id = ar.reporter_user_id
         LEFT JOIN public.profiles tp ON tp.id = ar.target_user_id
         LEFT JOIN public.rooms rm ON rm."roomId"::text = ar.target_room_id
         WHERE ${whereSql}
         ORDER BY
           (CASE WHEN ar.status = 'pending' THEN 0 WHEN ar.status = 'investigating' THEN 1 ELSE 2 END),
           (CASE WHEN (${PRIORITY_SQL}) = 'high' THEN 0 WHEN (${PRIORITY_SQL}) = 'medium' THEN 1 ELSE 2 END),
           ar.created_at DESC
         LIMIT $6 OFFSET $7`,
        [status, category, priority, days, likePattern, limit, offset],
      );

      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Abuse reports list error:", err);
      res.status(500).json({ error: "Failed to list abuse reports" });
    }
  });

  router.post("/api/admin/moderation/reports/bulk", requirePerm("moderation:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, ["ids", "status", "notes"])) {
      return;
    }
    const { ids, status, notes } = req.body || {};
    if (typeof status !== "string" || !["investigating", "resolved", "dismissed"].includes(status)) {
      res.status(400).json({ error: "Invalid target status" });
      return;
    }
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50) {
      res.status(400).json({ error: "Select between 1 and 50 reports" });
      return;
    }
    const validIds = Array.from(new Set(ids.filter((item): item is string => typeof item === "string" && UUID_RE.test(item))));
    if (validIds.length === 0) {
      res.status(400).json({ error: "No valid report IDs provided" });
      return;
    }
    const cleanNotes = typeof notes === "string" ? notes.trim().slice(0, 500) : "";
    const isTerminal = status === "resolved" || status === "dismissed";

    try {
      const updated = await pool.query<{ id: string }>(
        `UPDATE public.abuse_reports
         SET status = $1,
             resolved_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
             resolved_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
         WHERE id = ANY($4::uuid[])
         RETURNING id`,
        [status, isTerminal, req.admin!.userId, validIds],
      );
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: `report.bulk_${status}`,
        targetType: "abuse_report",
        targetId: validIds[0],
        afterState: { count: updated.rows.length, status, ids: updated.rows.map((r) => r.id) },
        reason: cleanNotes || null,
        req,
      });
      res.json({ success: true, updatedCount: updated.rows.length, status });
    } catch (err) {
      console.error("[Admin] Bulk report update error:", err);
      res.status(500).json({ error: "Failed to update selected reports" });
    }
  });

  router.get("/api/admin/moderation/reports/:id", requirePerm("moderation:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid report ID format" });
      return;
    }
    try {
      const reportRes = await pool.query(
        `SELECT
           ar.id,
           ar.reporter_user_id,
           rp.username AS reporter_username,
           rp.display_name AS reporter_display_name,
           ar.target_user_id,
           tp.username AS target_username,
           tp.display_name AS target_display_name,
           arl.enabled AS target_rooms_enabled,
           ar.target_room_id,
           rm."roomTitle" AS target_room_title,
           rm.status AS target_room_status,
           rm.access_policy AS target_room_policy,
           rm.joining_id AS target_room_joining_id,
           ar.category,
           (${PRIORITY_SQL}) AS priority,
           ar.reason,
           ar.context,
           ar.status,
           ar.created_at,
           ar.resolved_at,
           ar.resolved_by
         FROM public.abuse_reports ar
         LEFT JOIN public.profiles rp ON rp.id = ar.reporter_user_id
         LEFT JOIN public.profiles tp ON tp.id = ar.target_user_id
         LEFT JOIN public.account_room_limits arl ON arl.account_id = ar.target_user_id
         LEFT JOIN public.rooms rm ON rm."roomId"::text = ar.target_room_id
         WHERE ar.id = $1::uuid
         LIMIT 1`,
        [id],
      );
      if (reportRes.rows.length === 0) {
        res.status(404).json({ error: "Report not found" });
        return;
      }
      const report = reportRes.rows[0];
      const liveRoom = report.target_room_id
        ? rooms.get(report.target_room_id) || (report.target_room_joining_id ? rooms.get(report.target_room_joining_id) : undefined)
        : undefined;
      const liveParticipants = liveRoom && Array.isArray(liveRoom.roster)
        ? liveRoom.roster.filter((p) => !p.isScreenShare).length
        : 0;

      const [historyRes, relatedRes] = await Promise.all([
        pool.query(
          `SELECT id, actor_label, actor_role, action, reason, before_state, after_state, created_at
           FROM public.admin_audit_logs
           WHERE target_type = 'abuse_report' AND target_id = $1
           ORDER BY created_at DESC
           LIMIT 25`,
          [id],
        ),
        (report.target_user_id || report.target_room_id)
          ? pool.query(
            `SELECT
               ar.id, ar.category, (${PRIORITY_SQL}) AS priority, ar.status, ar.reason, ar.created_at
             FROM public.abuse_reports ar
             WHERE ar.id <> $1::uuid
               AND (
                 ($2::uuid IS NOT NULL AND ar.target_user_id = $2::uuid)
                 OR ($3::text IS NOT NULL AND ar.target_room_id = $3::text)
               )
             ORDER BY ar.created_at DESC
             LIMIT 10`,
            [id, report.target_user_id ?? null, report.target_room_id ?? null],
          )
          : Promise.resolve({ rows: [] }),
      ]);

      res.json({
        report: {
          ...report,
          target_room_live_participants: liveParticipants,
          target_room_is_live: Boolean(liveRoom),
        },
        history: historyRes.rows,
        related: relatedRes.rows,
      });
    } catch (err) {
      console.error("[Admin] Abuse report detail error:", err);
      res.status(500).json({ error: "Failed to load report details" });
    }
  });

  router.post("/api/admin/moderation/reports/:id/warn", requirePerm("moderation:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid report ID format" });
      return;
    }
    if (rejectUnexpectedBodyKeys(req, res, ["message", "reason"])) {
      return;
    }
    const cleanMessage = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 600) : "";
    const cleanReason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 400) : "";
    if (cleanMessage.length < 5) {
      res.status(400).json({ error: "Warning message must be at least 5 characters" });
      return;
    }
    try {
      const reportRes = await pool.query<{ id: string; target_user_id: string | null; status: string }>(
        `SELECT id, target_user_id, status FROM public.abuse_reports WHERE id = $1::uuid LIMIT 1`,
        [id],
      );
      if (reportRes.rows.length === 0) {
        res.status(404).json({ error: "Report not found" });
        return;
      }
      const targetUserId = reportRes.rows[0].target_user_id;
      if (!targetUserId) {
        res.status(400).json({ error: "This report is not linked to a user account" });
        return;
      }
      const eventId = `SYSTEM_ANNOUNCEMENT:${Date.now()}:${randomBytes(8).toString("hex")}`;
      const metadata = JSON.stringify({ action: "go_home" });
      const insertRes = await pool.query(
        `INSERT INTO public.notifications (user_id, type, title, body, metadata, event_id)
         VALUES ($1::uuid, 'SYSTEM_ANNOUNCEMENT', 'Community Guidelines Notice', $2, $3::jsonb, $4)
         RETURNING id, user_id, type, title, body, metadata, event_id, read_at, created_at`,
        [targetUserId, cleanMessage, metadata, eventId],
      );
      if (io && insertRes.rows[0]) {
        emitNotificationCreated(io, targetUserId, insertRes.rows[0]);
      }
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "report.user_warned",
        targetType: "abuse_report",
        targetId: id,
        afterState: { targetUserId },
        reason: cleanReason || cleanMessage,
        req,
      });
      res.status(201).json({ success: true });
    } catch (err) {
      console.error("[Admin] Warn user error:", err);
      res.status(500).json({ error: "Failed to send warning" });
    }
  });

  router.patch("/api/admin/moderation/reports/:id", requirePerm("moderation:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid report ID format" });
      return;
    }
    if (rejectUnexpectedBodyKeys(req, res, ["status", "notes"])) {
      return;
    }
    const { status, notes } = req.body || {};
    if (typeof status !== "string" || !(REPORT_STATUSES as readonly string[]).includes(status)) {
      res.status(400).json({ error: "Invalid report status" });
      return;
    }

    try {
      const beforeRes = await pool.query(`SELECT id, status, target_user_id, target_room_id FROM public.abuse_reports WHERE id = $1::uuid`, [id]);
      if (beforeRes.rows.length === 0) {
        res.status(404).json({ error: "Abuse report not found" });
        return;
      }

      const isTerminal = status === "resolved" || status === "dismissed";
      const updateRes = await pool.query(
        `UPDATE public.abuse_reports
         SET status = $1,
             resolved_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
             resolved_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
         WHERE id = $4::uuid
         RETURNING id, status, resolved_at, resolved_by`,
        [status, isTerminal, req.admin!.userId, id],
      );

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: `report.${status}`,
        targetType: "abuse_report",
        targetId: id,
        beforeState: beforeRes.rows[0],
        afterState: updateRes.rows[0],
        reason: typeof notes === "string" ? notes : null,
        req,
      });

      res.json({ success: true, report: updateRes.rows[0] });
    } catch (err) {
      console.error("[Admin] Abuse report update error:", err);
      res.status(500).json({ error: "Failed to update abuse report" });
    }
  });

  router.get("/api/admin/moderation/bans", requirePerm("moderation:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query);

    try {
      const countRes = await pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM public.room_bans`);
      const total = Number(countRes.rows[0]?.total) || 0;
      const itemsRes = await pool.query(
        `SELECT b.id, b."roomId", r."roomTitle", b.user_id, p.username, b.client_identity, b.banned_by, b.reason, b.created_at
         FROM public.room_bans b
         LEFT JOIN public.rooms r ON r."roomId" = b."roomId"
         LEFT JOIN public.profiles p ON p.id = b.user_id
         ORDER BY b.created_at DESC
         LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Room bans list error:", err);
      res.status(500).json({ error: "Failed to list room bans" });
    }
  });

  router.delete("/api/admin/moderation/bans/:id", requirePerm("moderation:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid ban ID format" });
      return;
    }

    try {
      const deleted = await pool.query(
        `DELETE FROM public.room_bans WHERE id = $1::uuid RETURNING id, "roomId", user_id, client_identity, reason`,
        [id],
      );
      if (deleted.rows.length === 0) {
        res.status(404).json({ error: "Ban record not found" });
        return;
      }

      const row = deleted.rows[0];
      let memRoom = rooms.get(row.roomId) as unknown as { bannedIdentities?: Set<string> } | undefined;
      if (!memRoom) {
        const aliasRes = await pool.query<{ joining_id: string | null }>(
          `SELECT joining_id FROM public.rooms WHERE "roomId" = $1::uuid LIMIT 1`,
          [row.roomId],
        ).catch(() => ({ rows: [] as Array<{ joining_id: string | null }> }));
        const joiningId = aliasRes.rows[0]?.joining_id;
        if (joiningId) {
          memRoom = rooms.get(joiningId) as unknown as { bannedIdentities?: Set<string> } | undefined;
        }
      }
      if (memRoom?.bannedIdentities) {
        if (row.client_identity) memRoom.bannedIdentities.delete(row.client_identity);
        if (row.user_id) memRoom.bannedIdentities.delete(row.user_id);
      }

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "room_ban.revoked",
        targetType: "room_ban",
        targetId: id,
        beforeState: row,
        reason: typeof req.body?.reason === "string" ? req.body.reason : null,
        req,
      });

      res.json({ success: true, revoked: row });
    } catch (err) {
      console.error("[Admin] Ban revoke error:", err);
      res.status(500).json({ error: "Failed to revoke room ban" });
    }
  });

  // ============================================================================
  // 6. SUBSCRIPTIONS & ENTITLEMENTS (NO BILLING/STRIPE — DB ENTITLEMENTS ONLY)
  // ============================================================================
  router.get("/api/admin/subscriptions/plans", requirePerm("subscriptions:read"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    try {
      const plansRes = await pool.query(`
        SELECT sp.*,
               (SELECT COUNT(*)::int FROM public.account_room_limits arl WHERE arl.plan_id = sp.id) AS account_count
        FROM public.subscription_plans sp
        ORDER BY sp.is_default DESC, sp.max_total_rooms ASC
      `);
      res.json({ plans: plansRes.rows });
    } catch (err) {
      console.error("[Admin] Plans list error:", err);
      res.status(500).json({ error: "Failed to load subscription plans" });
    }
  });

  router.get("/api/admin/subscriptions/accounts", requirePerm("subscriptions:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query);
    const rawPlanId = typeof req.query.planId === "string" ? req.query.planId.trim().slice(0, 64) : "";
    const planId = rawPlanId && SAFE_KEY_RE.test(rawPlanId) ? rawPlanId : null;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM public.account_room_limits WHERE ($1::text IS NULL OR plan_id = $1)`,
        [planId],
      );
      const total = Number(countRes.rows[0]?.total) || 0;

      const itemsRes = await pool.query(
        `SELECT
           arl.account_id, u.email, p.username, p.display_name,
           arl.plan_id, sp.display_name AS plan_display_name, arl.enabled,
           arl.override_total_rooms, arl.override_watch_rooms, arl.override_permanent_rooms,
           arl.override_participant_capacity, arl.override_room_duration_hours,
           COALESCE(aru.total_rooms, 0) AS usage_total_rooms,
           COALESCE(aru.watch_rooms, 0) AS usage_watch_rooms,
           COALESCE(aru.permanent_rooms, 0) AS usage_permanent_rooms,
           arl.updated_at
         FROM public.account_room_limits arl
         LEFT JOIN public.subscription_plans sp ON sp.id = arl.plan_id
         LEFT JOIN public.account_room_usage aru ON aru.account_id = arl.account_id
         LEFT JOIN public.profiles p ON p.id = arl.account_id
         LEFT JOIN ${getAuthSql().table} u ON u.id = arl.account_id
         WHERE ($1::text IS NULL OR arl.plan_id = $1)
         ORDER BY arl.updated_at DESC
         LIMIT $2 OFFSET $3`,
        [planId, limit, offset],
      );

      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Subscription accounts list error:", err);
      res.status(500).json({ error: "Failed to list account entitlements" });
    }
  });

  router.patch("/api/admin/subscriptions/accounts/:userId", requirePerm("subscriptions:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { userId } = req.params;
    if (!UUID_RE.test(userId)) {
      res.status(400).json({ error: "Invalid user ID format" });
      return;
    }

    if (rejectUnexpectedBodyKeys(req, res, [
      "plan_id",
      "enabled",
      "reason",
      "override_total_rooms",
      "override_watch_rooms",
      "override_permanent_rooms",
      "override_participant_capacity",
      "override_room_duration_hours",
    ])) {
      return;
    }
    const body = req.body || {};
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3) {
      res.status(400).json({ error: "A reason (min 3 characters) is required" });
      return;
    }

    let ovTotal: number | null | undefined;
    let ovWatch: number | null | undefined;
    let ovPerm: number | null | undefined;
    let ovCap: number | null | undefined;
    let ovDur: number | null | undefined;
    try {
      ovTotal = parseOptionalBoundedInt(body.override_total_rooms, 0, 500);
      ovWatch = parseOptionalBoundedInt(body.override_watch_rooms, 0, 500);
      ovPerm = parseOptionalBoundedInt(body.override_permanent_rooms, 0, 500);
      ovCap = parseOptionalBoundedInt(body.override_participant_capacity, 2, 100);
      ovDur = parseOptionalBoundedInt(body.override_room_duration_hours, 1, 168);
    } catch {
      res.status(400).json({ error: "One or more entitlement override values are out of range" });
      return;
    }

    try {
      const beforeRes = await pool.query(`SELECT * FROM public.account_room_limits WHERE account_id = $1::uuid`, [userId]);
      if (beforeRes.rows.length === 0) {
        res.status(404).json({ error: "Account entitlement record not found" });
        return;
      }

      const nextPlanId = typeof body.plan_id === "string" && body.plan_id.trim()
        ? body.plan_id.trim()
        : beforeRes.rows[0].plan_id;

      const planCheck = await pool.query(`SELECT id FROM public.subscription_plans WHERE id = $1 AND is_active = true`, [nextPlanId]);
      if (planCheck.rows.length === 0) {
        res.status(400).json({ error: "Unknown or inactive subscription plan" });
        return;
      }

      const nextEnabled = typeof body.enabled === "boolean" ? body.enabled : beforeRes.rows[0].enabled;
      const updateRes = await pool.query(
        `UPDATE public.account_room_limits
         SET plan_id = $1,
             enabled = $2,
             override_total_rooms = CASE WHEN $3 THEN $4::int ELSE override_total_rooms END,
             override_watch_rooms = CASE WHEN $5 THEN $6::int ELSE override_watch_rooms END,
             override_permanent_rooms = CASE WHEN $7 THEN $8::int ELSE override_permanent_rooms END,
             override_participant_capacity = CASE WHEN $9 THEN $10::int ELSE override_participant_capacity END,
             override_room_duration_hours = CASE WHEN $11 THEN $12::int ELSE override_room_duration_hours END,
             updated_at = clock_timestamp()
         WHERE account_id = $13::uuid
         RETURNING *`,
        [
          nextPlanId, nextEnabled,
          ovTotal !== undefined, ovTotal ?? null,
          ovWatch !== undefined, ovWatch ?? null,
          ovPerm !== undefined, ovPerm ?? null,
          ovCap !== undefined, ovCap ?? null,
          ovDur !== undefined, ovDur ?? null,
          userId,
        ],
      );

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "subscription.updated",
        targetType: "account_entitlement",
        targetId: userId,
        beforeState: beforeRes.rows[0],
        afterState: updateRes.rows[0],
        reason,
        req,
      });

      res.json({ success: true, entitlement: updateRes.rows[0] });
    } catch (err) {
      console.error("[Admin] Subscription update error:", err);
      res.status(500).json({ error: "Failed to update account entitlement" });
    }
  });

  // ============================================================================
  // 7. ANNOUNCEMENTS & NOTIFICATIONS
  // ============================================================================
  router.get("/api/admin/announcements", requirePerm("announcements:read"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    try {
      const result = await pool.query(`SELECT * FROM public.announcements ORDER BY created_at DESC LIMIT 100`);
      res.json({ items: result.rows });
    } catch (err) {
      console.error("[Admin] Announcements list error:", err);
      res.status(500).json({ error: "Failed to load announcements" });
    }
  });

  router.post("/api/admin/announcements", requirePerm("announcements:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, ["title", "body", "level", "action_label", "action_url", "is_active"])) {
      return;
    }
    const { title, body, level, action_label, action_url, is_active } = req.body || {};
    if (typeof title !== "string" || title.trim().length < 2 || title.trim().length > 160) {
      res.status(400).json({ error: "Title must be 2-160 characters" });
      return;
    }
    if (typeof body !== "string" || body.trim().length < 2 || body.trim().length > 2000) {
      res.status(400).json({ error: "Body must be 2-2000 characters" });
      return;
    }
    const safeLevel = typeof level === "string" && (ANNOUNCEMENT_LEVELS as readonly string[]).includes(level) ? level : "info";
    const safeActionLabel = typeof action_label === "string" && action_label.trim() ? action_label.trim().slice(0, 60) : null;
    const safeActionUrl = action_url ? (isSafeHttpUrl(action_url) ? action_url.trim() : null) : null;
    if (action_url && !safeActionUrl) {
      res.status(400).json({ error: "action_url must be a valid https URL" });
      return;
    }
    const active = Boolean(is_active);

    try {
      const inserted = await pool.query(
        `INSERT INTO public.announcements (title, body, level, action_label, action_url, is_active, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 THEN clock_timestamp() ELSE NULL END)
         RETURNING *`,
        [title.trim(), body.trim(), safeLevel, safeActionLabel, safeActionUrl, active],
      );

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "announcement.created",
        targetType: "announcement",
        targetId: inserted.rows[0].id,
        afterState: inserted.rows[0],
        req,
      });

      res.status(201).json({ success: true, announcement: inserted.rows[0] });
    } catch (err) {
      console.error("[Admin] Announcement create error:", err);
      res.status(500).json({ error: "Failed to create announcement" });
    }
  });

  router.patch("/api/admin/announcements/:id", requirePerm("announcements:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid announcement ID" });
      return;
    }
    if (rejectUnexpectedBodyKeys(req, res, ["title", "body", "level", "action_label", "action_url", "is_active"])) {
      return;
    }
    const body = req.body || {};

    try {
      const beforeRes = await pool.query(`SELECT * FROM public.announcements WHERE id = $1::uuid`, [id]);
      if (beforeRes.rows.length === 0) {
        res.status(404).json({ error: "Announcement not found" });
        return;
      }
      const prev = beforeRes.rows[0];
      const nextTitle = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 160) : prev.title;
      const nextBody = typeof body.body === "string" && body.body.trim() ? body.body.trim().slice(0, 2000) : prev.body;
      const nextLevel = typeof body.level === "string" && (ANNOUNCEMENT_LEVELS as readonly string[]).includes(body.level) ? body.level : prev.level;
      const nextActive = typeof body.is_active === "boolean" ? body.is_active : prev.is_active;
      const nextActionLabel =
        body.action_label !== undefined
          ? (typeof body.action_label === "string" && body.action_label.trim() ? body.action_label.trim().slice(0, 60) : null)
          : prev.action_label;
      let nextActionUrl: string | null = prev.action_url;
      if (body.action_url !== undefined) {
        if (body.action_url === null || (typeof body.action_url === "string" && !body.action_url.trim())) {
          nextActionUrl = null;
        } else if (typeof body.action_url === "string") {
          const candidate = body.action_url.trim();
          if (!isSafeHttpUrl(candidate)) {
            res.status(400).json({ error: "action_url must be a valid https URL" });
            return;
          }
          nextActionUrl = candidate;
        } else {
          res.status(400).json({ error: "action_url must be a valid https URL" });
          return;
        }
      }

      const updated = await pool.query(
        `UPDATE public.announcements
         SET title = $1, body = $2, level = $3, is_active = $4, action_label = $5, action_url = $6,
             published_at = CASE WHEN $4 AND published_at IS NULL THEN clock_timestamp() ELSE published_at END,
             updated_at = clock_timestamp()
         WHERE id = $7::uuid
         RETURNING *`,
        [nextTitle, nextBody, nextLevel, nextActive, nextActionLabel, nextActionUrl, id],
      );

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "announcement.updated",
        targetType: "announcement",
        targetId: id,
        beforeState: prev,
        afterState: updated.rows[0],
        req,
      });

      res.json({ success: true, announcement: updated.rows[0] });
    } catch (err) {
      console.error("[Admin] Announcement update error:", err);
      res.status(500).json({ error: "Failed to update announcement" });
    }
  });

  router.delete("/api/admin/announcements/:id", requirePerm("announcements:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid announcement ID" });
      return;
    }

    try {
      const deleted = await pool.query(`DELETE FROM public.announcements WHERE id = $1::uuid RETURNING *`, [id]);
      if (deleted.rows.length === 0) {
        res.status(404).json({ error: "Announcement not found" });
        return;
      }
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "announcement.deleted",
        targetType: "announcement",
        targetId: id,
        beforeState: deleted.rows[0],
        req,
      });
      res.json({ success: true });
    } catch (err) {
      console.error("[Admin] Announcement delete error:", err);
      res.status(500).json({ error: "Failed to delete announcement" });
    }
  });

  router.post("/api/admin/notifications/broadcast", requirePerm("announcements:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, ["title", "body", "userIds", "actionUrl", "reason", "sendEmail"])) {
      return;
    }
    const { title, body, userIds, actionUrl, reason, sendEmail } = req.body || {};
    if (typeof title !== "string" || title.trim().length < 2 || title.trim().length > 160) {
      res.status(400).json({ error: "Title must be 2-160 characters" });
      return;
    }
    if (typeof body !== "string" || body.trim().length < 2 || body.trim().length > 1000) {
      res.status(400).json({ error: "Body must be 2-1000 characters" });
      return;
    }
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (cleanReason.length < 3) {
      res.status(400).json({ error: "A reason (min 3 characters) is required" });
      return;
    }
    const safeActionUrl = actionUrl ? (isSafeHttpUrl(actionUrl) ? actionUrl.trim() : null) : null;
    if (actionUrl && !safeActionUrl) {
      res.status(400).json({ error: "actionUrl must be a valid https URL" });
      return;
    }

    let targetIds: string[] | null = null;
    if (Array.isArray(userIds) && userIds.length > 0) {
      const validIds = Array.from(new Set(userIds.filter((id): id is string => typeof id === "string" && UUID_RE.test(id))));
      if (validIds.length === 0) {
        res.status(400).json({ error: "No valid UUIDs provided in userIds" });
        return;
      }
      targetIds = validIds.slice(0, 500);
    }

    const eventId = `SYSTEM_ANNOUNCEMENT:${Date.now()}:${randomBytes(8).toString("hex")}`;
    const metadata = JSON.stringify({
      action: safeActionUrl ? "open_external" : "go_home",
      ...(safeActionUrl ? { targetUrl: safeActionUrl } : {}),
    });

    try {
      const insertRes = targetIds
        ? await pool.query(
          `INSERT INTO public.notifications (user_id, type, title, body, metadata, event_id)
           SELECT u.id, 'SYSTEM_ANNOUNCEMENT', $1, $2, $3::jsonb, $4
           FROM ${getAuthSql().table} u
           WHERE u.id = ANY($5::uuid[])
           ON CONFLICT (user_id, event_id, type) DO NOTHING
           RETURNING id, user_id, type, title, body, metadata, event_id, read_at, created_at`,
          [title.trim(), body.trim(), metadata, eventId, targetIds],
        )
        : await pool.query(
          `INSERT INTO public.notifications (user_id, type, title, body, metadata, event_id)
           SELECT u.id, 'SYSTEM_ANNOUNCEMENT', $1, $2, $3::jsonb, $4
           FROM ${getAuthSql().table} u
           WHERE u.${getAuthSql().verifiedCol} IS NOT NULL
           ON CONFLICT (user_id, event_id, type) DO NOTHING
           RETURNING id, user_id, type, title, body, metadata, event_id, read_at, created_at`,
          [title.trim(), body.trim(), metadata, eventId],
        );

      const deliveredRows = insertRes.rows || [];
      const deliveredCount = insertRes.rowCount ?? deliveredRows.length;

      // Push real-time in-app notification over Socket.IO /notifications namespace
      if (io && deliveredRows.length > 0) {
        for (const row of deliveredRows) {
          emitNotificationCreated(io, row.user_id, row);
        }
      }

      // Optional email outbox fan-out respecting opt-in preferences
      let emailsQueued = 0;
      if (sendEmail === true && deliveredRows.length > 0) {
        const emailPayload = JSON.stringify({
          subject: title.trim(),
          body: body.trim(),
          ...(safeActionUrl ? { ctaUrl: safeActionUrl, ctaLabel: "Learn more" } : {}),
        });
        const recipientIds = deliveredRows.map((r: any) => r.user_id);
        const notifIdMap = deliveredRows.map((r: any) => r.id);
        const emailHashSeed = createHash("sha256").update(eventId).digest("hex").slice(0, 16);
        const outboxRes = await pool.query(
          `INSERT INTO public.email_outbox (
             notification_id, user_id, template_key, delivery_profile,
             recipient_email, payload, provider_idempotency_key, status
           )
           SELECT
             x.notif_id,
             u.id,
             'SYSTEM_ANNOUNCEMENT',
             'transactional_system',
             u.email,
             $1::jsonb,
             'admin-broadcast:' || $2 || ':' || u.id::text,
             'PENDING'
           FROM unnest($3::uuid[], $4::uuid[]) AS x(uid, notif_id)
           INNER JOIN ${getAuthSql().table} u ON u.id = x.uid
           LEFT JOIN public.notification_preferences np ON np.user_id = u.id
           WHERE u.email IS NOT NULL
             AND COALESCE(np.email_enabled, true) = true
             AND COALESCE(np.system_announcements, true) = true
           ON CONFLICT (provider_idempotency_key) DO NOTHING`,
          [emailPayload, emailHashSeed, recipientIds, notifIdMap],
        );
        emailsQueued = outboxRes.rowCount ?? 0;
      }

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "notification.broadcast",
        targetType: "notification",
        targetId: eventId,
        afterState: {
          title: title.trim(),
          targeted: Boolean(targetIds),
          recipients: deliveredCount,
          sendEmail: sendEmail === true,
          emailsQueued,
        },
        reason: cleanReason,
        req,
      });

      res.status(201).json({ success: true, eventId, recipients: deliveredCount, emailsQueued });
    } catch (err) {
      console.error("[Admin] Notification broadcast error:", err);
      res.status(500).json({ error: "Failed to broadcast notification" });
    }
  });

  // ============================================================================
  // 8. EMAIL OPERATIONS
  // ============================================================================
  router.get("/api/admin/emails/summary", requirePerm("emails:read"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    try {
      const [statusRes, profileRes, suppressionsRes] = await Promise.all([
        pool.query(`SELECT status, COUNT(*)::int AS count FROM public.email_outbox GROUP BY status`),
        pool.query(`SELECT COALESCE(delivery_profile, 'default') AS profile, status, COUNT(*)::int AS count FROM public.email_outbox GROUP BY 1, 2 ORDER BY 1, 2`),
        pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM public.email_delivery_suppressions`),
      ]);
      res.json({
        byStatus: statusRes.rows,
        byProfile: profileRes.rows,
        suppressionsCount: Number(suppressionsRes.rows[0]?.total) || 0,
      });
    } catch (err) {
      console.error("[Admin] Email summary error:", err);
      res.status(500).json({ error: "Failed to load email summary" });
    }
  });

  router.get("/api/admin/emails/outbox", requirePerm("emails:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query);
    const rawStatus = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
    const status = ["PENDING", "RETRY", "PROCESSING", "SENT", "FAILED"].includes(rawStatus)
      ? rawStatus
      : null;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM public.email_outbox WHERE ($1::text IS NULL OR UPPER(status) = $1)`,
        [status],
      );
      const total = Number(countRes.rows[0]?.total) || 0;
      const itemsRes = await pool.query(
        `SELECT id, notification_id, user_id, template_key, delivery_profile, status,
                attempt_count, last_error_code, provider, provider_message_id,
                provider_delivery_status, sent_at, created_at, updated_at
         FROM public.email_outbox
         WHERE ($1::text IS NULL OR UPPER(status) = $1)
         ORDER BY created_at DESC
         LIMIT $2 OFFSET $3`,
        [status, limit, offset],
      );
      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Email outbox list error:", err);
      res.status(500).json({ error: "Failed to load email outbox" });
    }
  });

  router.post("/api/admin/emails/outbox/:id/retry", requirePerm("emails:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid outbox job ID" });
      return;
    }

    try {
      const updated = await pool.query(
        `UPDATE public.email_outbox
         SET status = 'PENDING',
             available_at = clock_timestamp(),
             locked_at = NULL,
             locked_by = NULL,
             last_error_code = NULL,
             updated_at = clock_timestamp()
         WHERE id = $1::uuid AND UPPER(status) = 'FAILED'
         RETURNING id, template_key, status, attempt_count`,
        [id],
      );
      if (updated.rows.length === 0) {
        res.status(409).json({ error: "Job not found or not in failed status" });
        return;
      }

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "email_outbox.retried",
        targetType: "email_outbox",
        targetId: id,
        afterState: updated.rows[0],
        req,
      });

      res.json({ success: true, job: updated.rows[0] });
    } catch (err) {
      console.error("[Admin] Email retry error:", err);
      res.status(500).json({ error: "Failed to retry email job" });
    }
  });

  router.get("/api/admin/emails/suppressions", requirePerm("emails:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query);
    try {
      const countRes = await pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM public.email_delivery_suppressions`);
      const total = Number(countRes.rows[0]?.total) || 0;
      const itemsRes = await pool.query(
        `SELECT email_hash, reason, source, created_at
         FROM public.email_delivery_suppressions
         ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Email suppressions list error:", err);
      res.status(500).json({ error: "Failed to load email suppressions" });
    }
  });

  router.delete("/api/admin/emails/suppressions/:hash", requirePerm("emails:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { hash } = req.params;
    if (!EMAIL_HASH_RE.test(hash)) {
      res.status(400).json({ error: "Invalid email hash format" });
      return;
    }

    try {
      const deleted = await pool.query(
        `DELETE FROM public.email_delivery_suppressions WHERE email_hash = $1 RETURNING email_hash, reason, source`,
        [hash.toLowerCase()],
      );
      if (deleted.rows.length === 0) {
        res.status(404).json({ error: "Suppression not found" });
        return;
      }
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "email_suppression.removed",
        targetType: "email_suppression",
        targetId: hash.toLowerCase(),
        beforeState: deleted.rows[0],
        reason: typeof req.body?.reason === "string" ? req.body.reason : null,
        req,
      });
      res.json({ success: true });
    } catch (err) {
      console.error("[Admin] Email suppression delete error:", err);
      res.status(500).json({ error: "Failed to remove email suppression" });
    }
  });

  // ============================================================================
  // 9. SYSTEM OPERATIONS & HEALTH
  // ============================================================================
  router.get("/api/admin/system/health", requirePerm("system:read"), async (_req: AuthedRequest, res: Response) => {
    const checks: Record<string, unknown> = {
      checkedAt: new Date().toISOString(),
      api: { status: "healthy", uptimeSeconds: Math.floor(process.uptime()), nodeVersion: process.version },
      memory: process.memoryUsage(),
      turn: {
        status: config.TURN_HOST && config.TURN_SHARED_SECRET ? "relay" : "stun_only",
        configured: Boolean(config.TURN_HOST && config.TURN_SHARED_SECRET),
      },
      roomsInMemory: new Set(rooms.values()).size,
    };

    // PostgreSQL check
    if (db) {
      const dbStart = Date.now();
      try {
        const dbRes = await db.query(
          `SELECT current_setting('server_version') AS version,
                  pg_database_size(current_database()) AS db_bytes,
                  (SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections`,
        );
        let cronJobs: unknown[] = [];
        try {
          const cronRes = await db.query(`SELECT jobid, jobname, schedule, active FROM cron.job ORDER BY jobid`);
          cronJobs = cronRes.rows;
        } catch {
          cronJobs = [];
        }
        checks.database = {
          status: "healthy",
          latencyMs: Date.now() - dbStart,
          version: dbRes.rows[0]?.version,
          sizeBytes: Number(dbRes.rows[0]?.db_bytes) || 0,
          connections: Number(dbRes.rows[0]?.connections) || 0,
          cronJobs,
        };
      } catch (err) {
        checks.database = { status: "degraded", error: err instanceof Error ? err.message : "DB check failed" };
      }
    } else {
      checks.database = { status: "unconfigured" };
    }

    // Redis check
    checks.redis = {
      core: coreRedis.client?.status || "disconnected",
      edge: edgeRedis.client?.status || "disconnected",
      metrics: metricsRedis.client?.status || "disconnected",
      snapshot: RedisMetrics.getSnapshot(),
    };

    // Remote email-service /healthz check
    if (config.EMAIL_SERVICE_URL) {
      const healthUrl = `${config.EMAIL_SERVICE_URL.replace(/\/+$/, "")}/healthz`;
      const start = Date.now();
      try {
        const fetcher = options.emailServiceHealthFetcher ?? (async (url: string) => {
          const resp = await fetch(url, { signal: AbortSignal.timeout(4000) });
          const body = await resp.json().catch(() => ({}));
          return { ok: resp.ok, status: resp.status, body };
        });
        const r = await fetcher(healthUrl);
        checks.emailService = {
          status: r.ok ? "healthy" : "degraded",
          httpStatus: r.status,
          latencyMs: Date.now() - start,
          details: r.body,
        };
      } catch (err) {
        checks.emailService = {
          status: "unreachable",
          latencyMs: Date.now() - start,
          error: err instanceof Error ? err.message : "Fetch failed",
        };
      }
    } else {
      checks.emailService = { status: "unconfigured" };
    }

    res.json(checks);
  });

  // ============================================================================
  // 10. AUDIT LOGS (IMMUTABLE READ-ONLY)
  // ============================================================================
  router.get("/api/admin/audit-logs", requirePerm("audit:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query, 100);
    const rawAction = typeof req.query.action === "string" ? req.query.action.trim().slice(0, 80) : "";
    const action = rawAction && SAFE_KEY_RE.test(rawAction) ? rawAction : null;
    const rawTargetType = typeof req.query.targetType === "string" ? req.query.targetType.trim().slice(0, 80) : "";
    const targetType = rawTargetType && SAFE_KEY_RE.test(rawTargetType) ? rawTargetType : null;
    const actorId = typeof req.query.actorId === "string" && UUID_RE.test(req.query.actorId) ? req.query.actorId : null;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM public.admin_audit_logs
         WHERE ($1::text IS NULL OR action = $1)
           AND ($2::text IS NULL OR target_type = $2)
           AND ($3::uuid IS NULL OR actor_id = $3::uuid)`,
        [action, targetType, actorId],
      );
      const total = Number(countRes.rows[0]?.total) || 0;
      const itemsRes = await pool.query(
        `SELECT id, actor_id, actor_label, actor_role, action, target_type, target_id,
                before_state, after_state, reason, ip_address, user_agent, created_at
         FROM public.admin_audit_logs
         WHERE ($1::text IS NULL OR action = $1)
           AND ($2::text IS NULL OR target_type = $2)
           AND ($3::uuid IS NULL OR actor_id = $3::uuid)
         ORDER BY created_at DESC
         LIMIT $4 OFFSET $5`,
        [action, targetType, actorId, limit, offset],
      );
      res.json({
        items: itemsRes.rows,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Audit logs list error:", err);
      res.status(500).json({ error: "Failed to load audit logs" });
    }
  });

  // ============================================================================
  // 11. ADMIN ACCESS CONTROL (SUPER_ADMIN ONLY)
  // ============================================================================
  router.get("/api/admin/access/members", requirePerm("access:manage"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    try {
      const membersRes = await pool.query(`
        SELECT am.user_id, u.email, p.username, p.display_name, am.role,
               am.granted_by, am.granted_at, am.revoked_at, am.notes
        FROM public.admin_members am
        LEFT JOIN ${getAuthSql().table} u ON u.id = am.user_id
        LEFT JOIN public.profiles p ON p.id = am.user_id
        ORDER BY (CASE WHEN am.revoked_at IS NULL THEN 0 ELSE 1 END), am.granted_at ASC
      `);
      res.json({
        roles: ADMIN_ROLES,
        rolePermissions: ROLE_PERMISSIONS,
        members: membersRes.rows,
      });
    } catch (err) {
      console.error("[Admin] Access members list error:", err);
      res.status(500).json({ error: "Failed to load admin members" });
    }
  });

  router.post("/api/admin/access/members", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { email, userId, role, notes } = req.body || {};
    if (!isValidAdminRole(role)) {
      res.status(400).json({ error: "Invalid admin role" });
      return;
    }

    try {
      let targetUser: { id: string; email: string } | undefined;
      if (typeof userId === "string" && UUID_RE.test(userId)) {
        const uRes = await pool.query<{ id: string; email: string }>(`SELECT id, email FROM ${getAuthSql().table} WHERE id = $1::uuid LIMIT 1`, [userId]);
        targetUser = uRes.rows[0];
      } else if (typeof email === "string" && email.trim()) {
        const uRes = await pool.query<{ id: string; email: string }>(`SELECT id, email FROM ${getAuthSql().table} WHERE lower(email) = lower($1) LIMIT 1`, [email.trim()]);
        targetUser = uRes.rows[0];
      } else {
        res.status(400).json({ error: "Provide an existing user email or userId" });
        return;
      }

      if (!targetUser) {
        res.status(404).json({ error: "User account not found" });
        return;
      }

      const cleanNotes = typeof notes === "string" ? notes.trim().slice(0, 500) || null : null;
      const upsertRes = await pool.query(
        `INSERT INTO public.admin_members (user_id, role, granted_by, notes, revoked_at, revoked_by, updated_at)
         VALUES ($1::uuid, $2, $3::uuid, $4, NULL, NULL, clock_timestamp())
         ON CONFLICT (user_id) DO UPDATE SET
           role = EXCLUDED.role,
           granted_by = EXCLUDED.granted_by,
           notes = EXCLUDED.notes,
           revoked_at = NULL,
           revoked_by = NULL,
           updated_at = clock_timestamp()
         RETURNING user_id, role, granted_by, granted_at, notes`,
        [targetUser.id, role, req.admin!.userId, cleanNotes],
      );

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "admin_member.granted",
        targetType: "admin_member",
        targetId: targetUser.id,
        afterState: { email: targetUser.email, role, notes: cleanNotes },
        req,
      });

      res.status(201).json({ success: true, member: { ...upsertRes.rows[0], email: targetUser.email } });
    } catch (err) {
      console.error("[Admin] Grant admin member error:", err);
      res.status(500).json({ error: "Failed to grant admin role" });
    }
  });

  router.patch("/api/admin/access/members/:userId", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { userId } = req.params;
    if (!UUID_RE.test(userId)) {
      res.status(400).json({ error: "Invalid user ID format" });
      return;
    }
    const { role, notes } = req.body || {};
    if (!isValidAdminRole(role)) {
      res.status(400).json({ error: "Invalid admin role" });
      return;
    }

    const hasConnect = typeof (pool as Pool).connect === "function";
    const client = hasConnect ? await (pool as Pool).connect() : null;
    const q = client ? client.query.bind(client) : pool.query.bind(pool);

    try {
      if (client) await client.query("BEGIN");
      const beforeRes = await q(
        `SELECT user_id, role, notes, revoked_at FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL${client ? " FOR UPDATE" : ""}`,
        [userId],
      );
      if (beforeRes.rows.length === 0) {
        if (client) await client.query("ROLLBACK").catch(() => undefined);
        res.status(404).json({ error: "Active admin member not found" });
        return;
      }
      const prev = beforeRes.rows[0];
      if (prev.role === "super_admin" && role !== "super_admin") {
        const superAdminsRes = await q(
          `SELECT user_id FROM public.admin_members WHERE role = 'super_admin' AND revoked_at IS NULL${client ? " FOR UPDATE" : ""}`,
        );
        if (superAdminsRes.rows.length <= 1) {
          if (client) await client.query("ROLLBACK").catch(() => undefined);
          res.status(409).json({ error: "Cannot demote the last active super_admin" });
          return;
        }
      }

      const cleanNotes = notes !== undefined ? (typeof notes === "string" ? notes.trim().slice(0, 500) || null : null) : prev.notes;
      const updateRes = await q(
        `UPDATE public.admin_members
         SET role = $1, notes = $2, updated_at = clock_timestamp()
         WHERE user_id = $3::uuid AND revoked_at IS NULL
         RETURNING user_id, role, notes, updated_at`,
        [role, cleanNotes, userId],
      );
      if (client) await client.query("COMMIT");

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "admin_member.role_updated",
        targetType: "admin_member",
        targetId: userId,
        beforeState: prev,
        afterState: updateRes.rows[0],
        req,
      });

      res.json({ success: true, member: updateRes.rows[0] });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => undefined);
      console.error("[Admin] Update admin member error:", err);
      res.status(500).json({ error: "Failed to update admin role" });
    } finally {
      if (client) client.release();
    }
  });

  router.delete("/api/admin/access/members/:userId", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { userId } = req.params;
    if (!UUID_RE.test(userId)) {
      res.status(400).json({ error: "Invalid user ID format" });
      return;
    }

    const hasConnect = typeof (pool as Pool).connect === "function";
    const client = hasConnect ? await (pool as Pool).connect() : null;
    const q = client ? client.query.bind(client) : pool.query.bind(pool);

    try {
      if (client) await client.query("BEGIN");
      const beforeRes = await q(
        `SELECT user_id, role FROM public.admin_members WHERE user_id = $1::uuid AND revoked_at IS NULL${client ? " FOR UPDATE" : ""}`,
        [userId],
      );
      if (beforeRes.rows.length === 0) {
        if (client) await client.query("ROLLBACK").catch(() => undefined);
        res.status(404).json({ error: "Active admin member not found" });
        return;
      }
      if (beforeRes.rows[0].role === "super_admin") {
        const superAdminsRes = await q(
          `SELECT user_id FROM public.admin_members WHERE role = 'super_admin' AND revoked_at IS NULL${client ? " FOR UPDATE" : ""}`,
        );
        if (superAdminsRes.rows.length <= 1) {
          if (client) await client.query("ROLLBACK").catch(() => undefined);
          res.status(409).json({ error: "Cannot revoke the last active super_admin" });
          return;
        }
      }

      const updateRes = await q(
        `UPDATE public.admin_members
         SET revoked_at = clock_timestamp(), revoked_by = $1::uuid, updated_at = clock_timestamp()
         WHERE user_id = $2::uuid AND revoked_at IS NULL
         RETURNING user_id, role, revoked_at`,
        [req.admin!.userId, userId],
      );
      if (client) await client.query("COMMIT");

      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "admin_member.revoked",
        targetType: "admin_member",
        targetId: userId,
        beforeState: beforeRes.rows[0],
        afterState: updateRes.rows[0],
        reason: typeof req.body?.reason === "string" ? req.body.reason : null,
        req,
      });

      res.json({ success: true });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => undefined);
      console.error("[Admin] Revoke admin member error:", err);
      res.status(500).json({ error: "Failed to revoke admin member" });
    } finally {
      if (client) client.release();
    }
  });

  return router;
}
