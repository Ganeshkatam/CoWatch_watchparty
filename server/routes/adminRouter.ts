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

import express, { type NextFunction, type Request, type Response, Router } from "express";
import fs from "node:fs";
import os from "node:os";
import v8 from "node:v8";
import type { Pool } from "pg";
import type { Server } from "socket.io";
import type { Room } from "../room.ts";
import config from "../config.ts";
import { postgres as defaultPostgres } from "../utils/postgres.ts";
import { supabaseAdmin as defaultSupabaseAdmin } from "../utils/supabase.ts";
import { coreRedis, edgeRedis, getOrFetch, invalidateCacheKey, l1Cache, metricsRedis, redisCount, redisEdge, redisSecurity, securityRedis, setCacheKey, RedisMetrics } from "../utils/redis.ts";
import { createAuthRepository } from "../auth/repository.ts";
import { emitNotificationCreated } from "../notifications/notificationSocketNamespace.ts";
import {
  ALLOWED_LANGUAGES,
  DEFAULT_PLATFORM_SETTINGS,
  IP_OR_CIDR_RE,
  getPlatformSettings,
  setPlatformSettingsCache,
} from "../utils/platformSettings.ts";
import { createHash, randomBytes } from "node:crypto";
import {
  ADMIN_ROLES,
  ROLE_PERMISSIONS,
  createAdminPermissionMiddleware,
  isAllowedAdminOrigin,
  isValidAdminRole,
  recordAdminAuditLog,
  resolveAdminSession,
  type AdminAuthDeps,
  type AdminPermission,
  type AdminPrincipal,
} from "../utils/adminAuth.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_HASH_RE = /^[0-9a-f]{64}$/i;
const SAFE_KEY_RE = /^[a-z0-9._-]+$/i;
const MAX_PAGINATION_PAGE = 10000;
const REPORT_STATUSES = ["pending", "investigating", "resolved", "dismissed"] as const;

export type AdminRealtimeTopic =
  | "overview"
  | "users"
  | "rooms"
  | "moderation"
  | "analytics"
  | "subscriptions"
  | "notifications"
  | "emails"
  | "system"
  | "audit"
  | "access"
  | "settings";

const TOPIC_PERMISSION: Readonly<Record<AdminRealtimeTopic, AdminPermission | null>> = {
  overview: "overview:read",
  users: "users:read",
  rooms: "rooms:read",
  moderation: "moderation:read",
  analytics: "overview:read",
  subscriptions: "subscriptions:read",
  notifications: "announcements:read",
  emails: "emails:read",
  system: "system:read",
  audit: "audit:read",
  access: "access:manage",
  settings: null,
};

let adminRealtimeIo: Server | null = null;
let adminPulseTimer: NodeJS.Timeout | null = null;

function mapApiMutationToTopics(method: string, path: string): AdminRealtimeTopic[] {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return [];
  if (path.startsWith("/api/auth/register") || path.startsWith("/api/auth/email/verify")) {
    return ["users", "overview", "analytics", "subscriptions"];
  }
  if (path.startsWith("/api/auth/login") || path.startsWith("/api/auth/logout")) {
    return ["users", "system", "analytics"];
  }
  if (path.startsWith("/api/admin/auth/")) {
    return ["access", "audit", "system", "settings"];
  }
  if (path.startsWith("/api/reports/abuse") || path.startsWith("/api/feedback")) {
    return ["moderation", "overview", "analytics"];
  }
  if (path.startsWith("/api/admin/users")) {
    return ["users", "overview", "analytics", "subscriptions", "audit"];
  }
  if (path.startsWith("/api/admin/rooms")) {
    return ["rooms", "overview", "analytics", "system", "audit"];
  }
  if (path.startsWith("/api/admin/moderation")) {
    return ["moderation", "overview", "analytics", "audit"];
  }
  if (path.startsWith("/api/admin/subscriptions")) {
    return ["subscriptions", "overview", "analytics", "settings", "audit"];
  }
  if (path.startsWith("/api/admin/announcements") || path.startsWith("/api/admin/notifications")) {
    return ["notifications", "overview", "settings", "audit"];
  }
  if (path.startsWith("/api/admin/emails")) {
    return ["emails", "overview", "analytics", "audit"];
  }
  if (path.startsWith("/api/admin/access")) {
    return ["access", "audit", "settings", "system"];
  }
  if (path.startsWith("/api/admin/settings")) {
    return ["settings", "access", "system"];
  }
  if (path.startsWith("/api/admin/account")) {
    return ["access"];
  }
  if (path.startsWith("/api/admin/feedback")) {
    return ["moderation", "overview", "analytics", "audit"];
  }
  return [];
}

export function emitAdminTopics(topics: readonly AdminRealtimeTopic[], reason?: string): void {
  if (topics.length === 0) return;
  if (reason !== "pulse") {
    void redisCount("adminMutations");
    if (topics.includes("overview")) {
      void invalidateCacheKey("admin:overview:v1").catch(() => {});
    }
    if (topics.includes("moderation")) {
      void invalidateCacheKey("admin:mod:summary:v1").catch(() => {});
    }
    if (topics.includes("subscriptions")) {
      void invalidateCacheKey("admin:plans:v1").catch(() => {});
    }
    if (topics.includes("system")) {
      void invalidateCacheKey("admin:system:health:v1").catch(() => {});
    }
  }
  if (!adminRealtimeIo) return;
  try {
    const nsp = adminRealtimeIo.of("/admin");
    if (nsp.sockets.size === 0) return;
    const at = new Date().toISOString();
    for (const topic of new Set(topics)) {
      const perm = TOPIC_PERMISSION[topic];
      const payload = { topic, at, reason: reason ?? null };
      if (perm) {
        nsp.to(`perm:${perm}`).emit("admin:update", payload);
      } else {
        nsp.emit("admin:update", payload);
      }
    }
  } catch (err) {
    console.error("[AdminRealtime] Failed to emit update:", err);
  }
}

export function disconnectAdminUser(userId: string, reason = "session_revoked"): void {
  if (!adminRealtimeIo) return;
  try {
    const nsp = adminRealtimeIo.of("/admin");
    nsp.to(`admin:user:${userId}`).emit("admin:session_revoked", { reason, at: new Date().toISOString() });
    nsp.in(`admin:user:${userId}`).disconnectSockets(true);
  } catch {
    // ignore disconnect errors
  }
}

export function registerAdminRealtimeNamespace(io: Server, deps: AdminAuthDeps = {}): void {
  const nsp = io.of("/admin");

  nsp.use(async (socket, next) => {
    try {
      const queryToken = (socket.handshake.query as Record<string, string>)?.token;
      if (queryToken) {
        return next(new Error("CREDENTIALS_IN_QUERY_REJECTED"));
      }
      const fakeReq = {
        method: "GET",
        headers: socket.handshake.headers || {},
      } as Request;
      if (!isAllowedAdminOrigin(fakeReq)) {
        return next(new Error("ORIGIN_NOT_ALLOWED"));
      }
      const auth = await resolveAdminSession(fakeReq, deps);
      if (!auth.authorized || !auth.principal) {
        return next(new Error(auth.error || "UNAUTHORIZED"));
      }
      (socket.data as { adminPrincipal?: AdminPrincipal }).adminPrincipal = auth.principal;
      next();
    } catch {
      next(new Error("AUTH_ERROR"));
    }
  });

  nsp.on("connection", (socket) => {
    const principal = (socket.data as { adminPrincipal?: AdminPrincipal }).adminPrincipal;
    if (!principal) {
      socket.disconnect(true);
      return;
    }
    socket.join(`admin:user:${principal.userId}`);
    for (const perm of principal.permissions) {
      socket.join(`perm:${perm}`);
    }
    socket.emit("admin:ready", { at: new Date().toISOString(), role: principal.role });

    socket.on("disconnect", () => {
      // socket.io removes socket from rooms automatically
    });
  });

  adminRealtimeIo = io;
  void getPlatformSettings(deps.postgres ?? defaultPostgres);
  if (adminPulseTimer) clearInterval(adminPulseTimer);
  adminPulseTimer = setInterval(() => {
    if (nsp.sockets.size > 0) {
      emitAdminTopics(["system"], "pulse");
    }
  }, 5000);
  if (typeof adminPulseTimer.unref === "function") {
    adminPulseTimer.unref();
  }
  console.log("[admin] /admin Socket.IO realtime namespace registered");
}

interface HourlyApiBucket {
  hourKey: string;
  label: string;
  requests: number;
  errors: number;
  latencies: number[];
}

const API_METRICS_MAX_HOURS = 24;
const API_METRICS_MAX_SAMPLES_PER_HOUR = 200;
const API_METRICS_GLOBAL_SAMPLES = 500;
const API_METRICS_REDIS_TTL_SECONDS = 48 * 3600;
const apiHourlyBuckets = new Map<string, HourlyApiBucket>();
const pendingApiBuckets = new Map<string, { requests: number; errors: number; latencies: number[] }>();
const apiGlobalLatencies: number[] = [];
let apiTotalRequests = 0;
let apiTotalErrors = 0;
let apiMetricsFlushTimer: NodeJS.Timeout | null = null;
let apiMetricsFlushInFlight = false;

function formatHourKey(date: Date): { key: string; label: string } {
  const iso = date.toISOString().slice(0, 13);
  const hour = date.getUTCHours();
  const ampm = hour >= 12 ? "PM" : "AM";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return { key: iso, label: `${h12} ${ampm}` };
}

function apiMetricKey(kind: "req" | "err" | "lat", hourKey: string): string {
  return `metrics:api:${kind}:${hourKey}`;
}

let prevCpuUsage = process.cpuUsage();
let prevCpuSampleAt = performance.now();
let lastProcessCpuPct = 0;

function readNumericFile(filePath: string): number | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw || raw === "max") return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

function readContainerCpuCores(): number {
  const hostCores = Math.max(1, os.cpus().length || 1);
  // cgroup v2: "<quota> <period>"
  try {
    const raw = fs.readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim();
    const [quotaStr, periodStr] = raw.split(/\s+/);
    if (quotaStr && quotaStr !== "max" && periodStr) {
      const quota = Number(quotaStr);
      const period = Number(periodStr);
      if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
        return Math.max(0.1, Math.min(hostCores, quota / period));
      }
    }
  } catch {
    // ignore outside cgroup v2
  }
  // cgroup v1 fallback
  const quota = readNumericFile("/sys/fs/cgroup/cpu/cpu.cfs_quota_us");
  const period = readNumericFile("/sys/fs/cgroup/cpu/cpu.cfs_period_us");
  if (quota && period && quota > 0 && period > 0) {
    return Math.max(0.1, Math.min(hostCores, quota / period));
  }
  return hostCores;
}

function readContainerMemory(): { usedBytes: number; limitBytes: number; scoped: boolean } {
  const hostTotal = os.totalmem();
  const rss = process.memoryUsage().rss;
  // cgroup v2
  const v2Current = readNumericFile("/sys/fs/cgroup/memory.current");
  const v2Max = readNumericFile("/sys/fs/cgroup/memory.max");
  if (v2Current !== null && v2Max !== null && v2Max > 0 && v2Max < 1e15) {
    return { usedBytes: v2Current, limitBytes: v2Max, scoped: true };
  }
  // cgroup v1
  const v1Current = readNumericFile("/sys/fs/cgroup/memory/memory.usage_in_bytes");
  const v1Limit = readNumericFile("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  if (v1Current !== null && v1Limit !== null && v1Limit > 0 && v1Limit < Math.min(1e15, hostTotal * 2)) {
    return { usedBytes: v1Current, limitBytes: v1Limit, scoped: true };
  }
  // Outside a memory-capped container, report this Node process RSS against host total RAM.
  return { usedBytes: rss, limitBytes: Math.max(rss, hostTotal), scoped: false };
}

function sampleProcessResourceStats() {
  const now = performance.now();
  const elapsedMs = now - prevCpuSampleAt;
  const cpuCores = readContainerCpuCores();
  // Require at least 250ms between samples so rapid polls never spike spuriously.
  if (elapsedMs >= 250) {
    const delta = process.cpuUsage(prevCpuUsage);
    prevCpuUsage = process.cpuUsage();
    prevCpuSampleAt = now;
    const cpuUsedMs = (delta.user + delta.system) / 1000;
    const pct = (cpuUsedMs / (elapsedMs * cpuCores)) * 100;
    lastProcessCpuPct = Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
  }
  const mem = readContainerMemory();
  const heapStats = v8.getHeapStatistics();
  const heapLimitBytes = heapStats.heap_size_limit > 0 ? heapStats.heap_size_limit : process.memoryUsage().heapTotal;
  const usedMemPct = mem.limitBytes > 0 ? Math.round((mem.usedBytes / mem.limitBytes) * 1000) / 10 : 0;
  return {
    cpuPct: lastProcessCpuPct,
    cpuCores: Math.round(cpuCores * 100) / 100,
    usedMemBytes: mem.usedBytes,
    limitMemBytes: mem.limitBytes,
    freeMemBytes: Math.max(0, mem.limitBytes - mem.usedBytes),
    usedMemPct: Math.min(100, usedMemPct),
    containerScoped: mem.scoped,
    heapLimitBytes,
  };
}

function computeP95(samples: number[]): number | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return Math.round(sorted[idx]);
}

function ensureApiMetricsTimer(): void {
  if (apiMetricsFlushTimer) return;
  apiMetricsFlushTimer = setInterval(() => {
    void flushApiMetrics();
  }, 10_000);
  if (apiMetricsFlushTimer.unref) apiMetricsFlushTimer.unref();
}

export async function flushApiMetrics(): Promise<void> {
  if (apiMetricsFlushInFlight || pendingApiBuckets.size === 0 || !metricsRedis.isReady()) {
    return;
  }
  apiMetricsFlushInFlight = true;
  const snapshot = Array.from(pendingApiBuckets.entries());
  pendingApiBuckets.clear();
  try {
    await metricsRedis.execute("analytics", "pipeline", async (client) => {
      const pipe = client.pipeline();
      for (const [hourKey, delta] of snapshot) {
        if (delta.requests > 0) {
          const rk = apiMetricKey("req", hourKey);
          pipe.incrby(rk, delta.requests);
          pipe.expire(rk, API_METRICS_REDIS_TTL_SECONDS);
        }
        if (delta.errors > 0) {
          const ek = apiMetricKey("err", hourKey);
          pipe.incrby(ek, delta.errors);
          pipe.expire(ek, API_METRICS_REDIS_TTL_SECONDS);
        }
        if (delta.latencies.length > 0) {
          const lk = apiMetricKey("lat", hourKey);
          pipe.rpush(lk, ...delta.latencies.map((v) => String(Math.round(v))));
          pipe.ltrim(lk, -API_METRICS_MAX_SAMPLES_PER_HOUR, -1);
          pipe.expire(lk, API_METRICS_REDIS_TTL_SECONDS);
        }
      }
      await pipe.exec();
    });
  } catch {
    // Re-queue unflushed deltas so transient Redis glitches never drop real stats.
    for (const [hourKey, delta] of snapshot) {
      let current = pendingApiBuckets.get(hourKey);
      if (!current) {
        current = { requests: 0, errors: 0, latencies: [] };
        pendingApiBuckets.set(hourKey, current);
      }
      current.requests += delta.requests;
      current.errors += delta.errors;
      const merged = [...delta.latencies, ...current.latencies];
      current.latencies = merged.slice(-API_METRICS_MAX_SAMPLES_PER_HOUR);
    }
  } finally {
    apiMetricsFlushInFlight = false;
  }
}

function recordApiRequest(durationMs: number, statusCode: number): void {
  ensureApiMetricsTimer();
  const now = new Date();
  const { key, label } = formatHourKey(now);
  let bucket = apiHourlyBuckets.get(key);
  if (!bucket) {
    bucket = { hourKey: key, label, requests: 0, errors: 0, latencies: [] };
    apiHourlyBuckets.set(key, bucket);
    if (apiHourlyBuckets.size > API_METRICS_MAX_HOURS + 2) {
      const oldestKey = apiHourlyBuckets.keys().next().value;
      if (oldestKey) apiHourlyBuckets.delete(oldestKey);
    }
  }
  const safeMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  apiTotalRequests += 1;
  bucket.requests += 1;
  if (statusCode >= 500) {
    apiTotalErrors += 1;
    bucket.errors += 1;
  }
  if (bucket.latencies.length >= API_METRICS_MAX_SAMPLES_PER_HOUR) {
    bucket.latencies.shift();
  }
  bucket.latencies.push(safeMs);
  if (apiGlobalLatencies.length >= API_METRICS_GLOBAL_SAMPLES) {
    apiGlobalLatencies.shift();
  }
  apiGlobalLatencies.push(safeMs);

  let pending = pendingApiBuckets.get(key);
  if (!pending) {
    pending = { requests: 0, errors: 0, latencies: [] };
    pendingApiBuckets.set(key, pending);
    if (pendingApiBuckets.size > API_METRICS_MAX_HOURS + 2) {
      const oldestKey = pendingApiBuckets.keys().next().value;
      if (oldestKey) pendingApiBuckets.delete(oldestKey);
    }
  }
  pending.requests += 1;
  if (statusCode >= 500) pending.errors += 1;
  if (pending.latencies.length >= API_METRICS_MAX_SAMPLES_PER_HOUR) {
    pending.latencies.shift();
  }
  pending.latencies.push(safeMs);
}

export function apiMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const isApi = req.path.startsWith("/api/");
  const isFeedbackAlias = req.path === "/reports/abuse" || req.path === "/feedback";
  if (!isApi && !isFeedbackAlias) {
    next();
    return;
  }
  const startedAt = performance.now();
  res.on("finish", () => {
    if (isApi) {
      recordApiRequest(performance.now() - startedAt, res.statusCode);
    }
    if (res.statusCode < 400) {
      const normalizedPath = isFeedbackAlias ? `/api${req.path}` : req.path;
      const topics = mapApiMutationToTopics(req.method, normalizedPath);
      if (topics.length > 0) {
        emitAdminTopics(topics, `${req.method} ${normalizedPath}`);
      }
    }
  });
  next();
}

async function getApiMetricsSnapshotAsync() {
  const now = new Date();
  const hours: Array<{ key: string; label: string }> = [];
  for (let i = API_METRICS_MAX_HOURS - 1; i >= 0; i--) {
    hours.push(formatHourKey(new Date(now.getTime() - i * 3600_000)));
  }

  let persistent = false;
  const redisReqs = new Map<string, number>();
  const redisErrs = new Map<string, number>();
  const redisLats = new Map<string, number[]>();

  if (metricsRedis.isReady()) {
    try {
      const reqKeys = hours.map((h) => apiMetricKey("req", h.key));
      const errKeys = hours.map((h) => apiMetricKey("err", h.key));
      const res = await metricsRedis.execute("analytics", "pipeline", async (client) => {
        const pipe = client.pipeline();
        pipe.mget(...reqKeys);
        pipe.mget(...errKeys);
        for (const h of hours) {
          pipe.lrange(apiMetricKey("lat", h.key), 0, -1);
        }
        return pipe.exec();
      });
      if (Array.isArray(res) && res.length >= 2 + hours.length) {
        const reqVals = Array.isArray(res[0]?.[1]) ? (res[0][1] as Array<string | null>) : [];
        const errVals = Array.isArray(res[1]?.[1]) ? (res[1][1] as Array<string | null>) : [];
        for (let i = 0; i < hours.length; i++) {
          const hKey = hours[i].key;
          const rCount = Number(reqVals[i] ?? 0);
          const eCount = Number(errVals[i] ?? 0);
          if (Number.isFinite(rCount) && rCount > 0) redisReqs.set(hKey, rCount);
          if (Number.isFinite(eCount) && eCount > 0) redisErrs.set(hKey, eCount);
          const rawLats = Array.isArray(res[2 + i]?.[1]) ? (res[2 + i][1] as string[]) : [];
          const parsedLats = rawLats.map(Number).filter((n) => Number.isFinite(n) && n >= 0);
          if (parsedLats.length > 0) redisLats.set(hKey, parsedLats);
        }
        persistent = true;
      }
    } catch {
      persistent = false;
    }
  }

  const allSamples24h: number[] = [];
  const series = hours.map(({ key, label }) => {
    if (persistent) {
      const pending = pendingApiBuckets.get(key);
      const requests = (redisReqs.get(key) ?? 0) + (pending?.requests ?? 0);
      const errors = (redisErrs.get(key) ?? 0) + (pending?.errors ?? 0);
      const samples = [...(redisLats.get(key) ?? []), ...(pending?.latencies ?? [])];
      for (const s of samples) allSamples24h.push(s);
      return { hourKey: key, label, requests, errors, p95Ms: computeP95(samples) };
    }
    const bucket = apiHourlyBuckets.get(key);
    if (bucket) {
      for (const s of bucket.latencies) allSamples24h.push(s);
    }
    return {
      hourKey: key,
      label,
      requests: bucket?.requests ?? 0,
      errors: bucket?.errors ?? 0,
      p95Ms: bucket ? computeP95(bucket.latencies) : null,
    };
  });

  const requests24h = series.reduce((sum, b) => sum + b.requests, 0);
  const errors24h = series.reduce((sum, b) => sum + b.errors, 0);
  const activeHours = series.filter((b) => b.requests > 0).length;
  return {
    totalRequests: apiTotalRequests,
    totalErrors: apiTotalErrors,
    requests24h,
    errors24h,
    errorRatePct: requests24h > 0 ? Math.round((errors24h / requests24h) * 10000) / 100 : 0,
    p95Ms: computeP95(persistent ? allSamples24h : apiGlobalLatencies),
    persistent,
    activeHours,
    series,
  };
}

function maskEmailAddress(email: string | null | undefined): string | null {
  if (!email || typeof email !== "string") return null;
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function classifyEmailCategory(templateKey: string | null | undefined, deliveryProfile: string | null | undefined): string {
  const key = (templateKey || "").toLowerCase();
  const profile = (deliveryProfile || "").toLowerCase();
  if (key.includes("verify") || key.includes("reset") || key.includes("magic") || key.includes("otp") || key.includes("mfa") || key.includes("login") || key.includes("password") || profile === "auth") {
    return "Account & Sign-in";
  }
  if (key.includes("room") || key.includes("invite") || key.includes("party") || key.includes("join")) {
    return "Rooms & Invites";
  }
  if (key.includes("mod") || key.includes("report") || key.includes("ban") || key.includes("warn") || key.includes("suspend")) {
    return "Safety & Moderation";
  }
  return "System & Updates";
}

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
    let cachedOverview = l1Cache.get<Record<string, unknown>>("admin:overview:v1");
    if (!cachedOverview && redisEdge.isAvailable()) {
      cachedOverview = (await redisEdge.get<Record<string, unknown>>("admin:overview:v1")) ?? undefined;
      if (cachedOverview) {
        l1Cache.set("admin:overview:v1", cachedOverview, 5_000);
        RedisMetrics.recordCacheHit("admin_overview");
      }
    }
    if (cachedOverview) {
      res.json(cachedOverview);
      return;
    }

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

      const overviewPayload = {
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
          redisSecurity: redisSecurity.getStatus(),
          redisShared: {
            metricsSharesEdge: metricsRedis === edgeRedis,
            securitySharesCore: !securityRedis.client,
          },
          emailServiceConfigured: Boolean(config.EMAIL_SERVICE_URL && config.EMAIL_SERVICE_API_SECRET),
          turnMode: config.TURN_HOST && config.TURN_SHARED_SECRET ? "relay" : "stun_only",
        },
        recentAudit: recentAuditRes.rows,
      };
      void setCacheKey("admin:overview:v1", overviewPayload, { l1TtlMs: 5_000, l2TtlSec: 20 });
      res.json(overviewPayload);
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
    const analyticsCacheKey = `admin:analytics:v1:${days}`;
    let cachedAnalytics = l1Cache.get<Record<string, unknown>>(analyticsCacheKey);
    if (!cachedAnalytics && redisEdge.isAvailable()) {
      cachedAnalytics = (await redisEdge.get<Record<string, unknown>>(analyticsCacheKey)) ?? undefined;
      if (cachedAnalytics) {
        l1Cache.set(analyticsCacheKey, cachedAnalytics, 15_000);
        RedisMetrics.recordCacheHit("admin_analytics");
      }
    }
    if (cachedAnalytics) {
      res.json(cachedAnalytics);
      return;
    }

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
        reportsByCategoryRes,
        activeUsersRes,
        recentActivityRes,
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
          open_reports: number;
          total_reports: number;
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM ${getAuthSql().table}) AS total_users,
             (SELECT COUNT(*)::int FROM ${getAuthSql().table} WHERE ${getAuthSql().verifiedCol} IS NOT NULL) AS verified_users,
             (SELECT COUNT(*)::int FROM public.rooms) AS total_rooms,
             (SELECT COUNT(*)::int FROM public.rooms WHERE status = 'active') AS active_rooms,
             (SELECT COUNT(*)::int FROM public.rooms WHERE "isPermanent" = true) AS permanent_rooms,
             (SELECT COUNT(*)::int FROM public.room_messages) AS total_messages,
             (SELECT COUNT(*)::int FROM public.room_bans) AS total_bans,
             (SELECT COUNT(*)::int FROM public.abuse_reports WHERE status IN ('pending', 'investigating')) AS open_reports,
             (SELECT COUNT(*)::int FROM public.abuse_reports) AS total_reports`,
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
          reports_curr: number;
          reports_prev: number;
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
             (SELECT COUNT(*)::int FROM public.abuse_reports WHERE created_at::date >= current_date - ($1::int - 1)) AS reports_curr,
             (SELECT COUNT(*)::int FROM public.abuse_reports WHERE created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS reports_prev,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'SENT' AND created_at::date >= current_date - ($1::int - 1)) AS email_sent_curr,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'FAILED' AND created_at::date >= current_date - ($1::int - 1)) AS email_failed_curr,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'SENT' AND created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS email_sent_prev,
             (SELECT COUNT(*)::int FROM public.email_outbox WHERE UPPER(status) = 'FAILED' AND created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS email_failed_prev,
             (SELECT ROUND(AVG(rating)::numeric, 2)::text FROM public.feedback WHERE rating IS NOT NULL AND created_at::date >= current_date - ($1::int - 1)) AS rating_curr,
             (SELECT ROUND(AVG(rating)::numeric, 2)::text FROM public.feedback WHERE rating IS NOT NULL AND created_at::date >= current_date - ($1::int * 2 - 1) AND created_at::date < current_date - ($1::int - 1)) AS rating_prev`,
          [days],
        ),
        pool.query<{ category: string; count: number }>(
          `SELECT category, COUNT(*)::int AS count FROM public.abuse_reports GROUP BY category ORDER BY count DESC`,
        ),
        pool.query<{ active_users_window: number; live_sessions: number; active_users_24h: number }>(
          `SELECT
             (SELECT COUNT(*)::int FROM public.active_user WHERE "lastActiveTime" >= clock_timestamp() - make_interval(days => $1::int)) AS active_users_window,
             (SELECT COUNT(*)::int FROM public.active_user WHERE "lastActiveTime" >= clock_timestamp() - interval '24 hours') AS active_users_24h,
             ${getAuthSql().isCustom ? `(SELECT COUNT(*)::int FROM app_auth.user_sessions WHERE revoked_at IS NULL AND idle_expires_at > clock_timestamp())` : `0`} AS live_sessions`,
          [days],
        ),
        pool.query<{ id: string; kind: string; title: string; created_at: string }>(
          `(SELECT id::text, 'audit' AS kind, action AS title, created_at::text
            FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 4)
           UNION ALL
           (SELECT "roomId"::text AS id, 'room' AS kind, COALESCE(NULLIF("roomTitle", ''), 'Watch Room') AS title, "creationTime"::text AS created_at
            FROM public.rooms ORDER BY "creationTime" DESC LIMIT 4)
           UNION ALL
           (SELECT p.id::text, 'user' AS kind, COALESCE(NULLIF(p.display_name, ''), NULLIF(p.username, ''), 'New member') AS title, u.created_at::text
            FROM ${getAuthSql().table} u LEFT JOIN public.profiles p ON p.id = u.id
            ORDER BY u.created_at DESC LIMIT 4)
           ORDER BY created_at DESC LIMIT 8`,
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
        open_reports: 0,
        total_reports: 0,
      };
      const act = activeUsersRes.rows[0] ?? { active_users_window: 0, live_sessions: 0, active_users_24h: 0 };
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

      const overviewPayload = {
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
          openReports: sum.open_reports,
          totalReports: sum.total_reports,
          activeUsersWindow: act.active_users_window,
          activeUsers24h: act.active_users_24h,
          liveSessions: act.live_sessions,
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
          reports: {
            current: pw?.reports_curr ?? 0,
            previous: pw?.reports_prev ?? 0,
            changePct: pw ? computePctChange(pw.reports_curr, pw.reports_prev) : null,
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
          reportsByCategory: reportsByCategoryRes.rows,
          emailsByStatus: emailsByStatusRes.rows,
          plans: plansDistRes.rows,
          topHosts: topHostsRes.rows.map((h) => ({
            ownerId: h.owner_id,
            label: h.label,
            roomCount: h.room_count,
            activeCount: h.active_count,
          })),
        },
        recentActivity: recentActivityRes.rows,
        feedback: {
          total: feedbackSummaryRes.rows[0]?.total ?? 0,
          avgRating: feedbackSummaryRes.rows[0]?.avg_rating ? Number(feedbackSummaryRes.rows[0].avg_rating) : null,
          newCount: feedbackSummaryRes.rows[0]?.new_count ?? 0,
          actionedCount: feedbackSummaryRes.rows[0]?.actioned_count ?? 0,
        },
        emailDeliveryRate,
      };
      void setCacheKey(analyticsCacheKey, overviewPayload, { l1TtlMs: 15_000, l2TtlSec: 60 });
      res.json(overviewPayload);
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
    const policy = await getPlatformSettings(pool);
    if (policy.require_reason_for_sensitive_actions && cleanReason.length < 3) {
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
    const policy = await getPlatformSettings(pool);
    if (policy.require_reason_for_sensitive_actions && cleanReason.length < 3) {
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
    const policy = await getPlatformSettings(pool);
    if (policy.require_reason_for_sensitive_actions && cleanReason.length < 3) {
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
    let cachedMod = l1Cache.get<Record<string, unknown>>("admin:mod:summary:v1");
    if (!cachedMod && redisEdge.isAvailable()) {
      cachedMod = (await redisEdge.get<Record<string, unknown>>("admin:mod:summary:v1")) ?? undefined;
      if (cachedMod) {
        l1Cache.set("admin:mod:summary:v1", cachedMod, 5_000);
        RedisMetrics.recordCacheHit("admin_mod_summary");
      }
    }
    if (cachedMod) {
      res.json(cachedMod);
      return;
    }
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
      const modPayload = {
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
      };
      void setCacheKey("admin:mod:summary:v1", modPayload, { l1TtlMs: 5_000, l2TtlSec: 20 });
      res.json(modPayload);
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
  router.get("/api/admin/subscriptions/summary", requirePerm("subscriptions:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const rawDays = Number(req.query.days);
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(7, Math.floor(rawDays))) : 30;

    try {
      const [plansSummaryRes, accountsSummaryRes, distRes, recentRes, seriesRes] = await Promise.all([
        pool.query<{ total_plans: number; active_plans: number; inactive_plans: number }>(`
          SELECT
            COUNT(*)::int AS total_plans,
            COUNT(*) FILTER (WHERE is_active = true)::int AS active_plans,
            COUNT(*) FILTER (WHERE is_active = false)::int AS inactive_plans
          FROM public.subscription_plans
        `),
        pool.query<{
          total_accounts: number;
          enabled_accounts: number;
          disabled_accounts: number;
          override_accounts: number;
          total_rooms_used: number;
          permanent_rooms_used: number;
        }>(`
          SELECT
            COUNT(*)::int AS total_accounts,
            COUNT(*) FILTER (WHERE arl.enabled = true)::int AS enabled_accounts,
            COUNT(*) FILTER (WHERE arl.enabled = false)::int AS disabled_accounts,
            COUNT(*) FILTER (WHERE
              arl.override_total_rooms IS NOT NULL
              OR arl.override_watch_rooms IS NOT NULL
              OR arl.override_permanent_rooms IS NOT NULL
              OR arl.override_participant_capacity IS NOT NULL
              OR arl.override_room_duration_hours IS NOT NULL
            )::int AS override_accounts,
            COALESCE(SUM(COALESCE(aru.total_rooms, 0)), 0)::int AS total_rooms_used,
            COALESCE(SUM(COALESCE(aru.permanent_rooms, 0)), 0)::int AS permanent_rooms_used
          FROM public.account_room_limits arl
          LEFT JOIN public.account_room_usage aru ON aru.account_id = arl.account_id
        `),
        pool.query<{
          plan_id: string;
          display_name: string;
          is_active: boolean;
          is_default: boolean;
          account_count: number;
          enabled_count: number;
          rooms_used: number;
          permanent_used: number;
        }>(`
          SELECT
            sp.id AS plan_id,
            sp.display_name,
            sp.is_active,
            sp.is_default,
            COUNT(arl.account_id)::int AS account_count,
            COUNT(arl.account_id) FILTER (WHERE arl.enabled = true)::int AS enabled_count,
            COALESCE(SUM(COALESCE(aru.total_rooms, 0)), 0)::int AS rooms_used,
            COALESCE(SUM(COALESCE(aru.permanent_rooms, 0)), 0)::int AS permanent_used
          FROM public.subscription_plans sp
          LEFT JOIN public.account_room_limits arl ON arl.plan_id = sp.id
          LEFT JOIN public.account_room_usage aru ON aru.account_id = arl.account_id
          GROUP BY sp.id, sp.display_name, sp.is_active, sp.is_default, sp.max_total_rooms
          ORDER BY sp.is_default DESC, sp.max_total_rooms ASC
        `),
        pool.query(`
          SELECT
            arl.account_id,
            u.email,
            p.username,
            p.display_name,
            arl.plan_id,
            sp.display_name AS plan_display_name,
            arl.enabled,
            arl.updated_at,
            COALESCE(aru.total_rooms, 0) AS usage_total_rooms
          FROM public.account_room_limits arl
          LEFT JOIN public.subscription_plans sp ON sp.id = arl.plan_id
          LEFT JOIN public.account_room_usage aru ON aru.account_id = arl.account_id
          LEFT JOIN public.profiles p ON p.id = arl.account_id
          LEFT JOIN ${getAuthSql().table} u ON u.id = arl.account_id
          ORDER BY arl.updated_at DESC
          LIMIT 6
        `),
        pool.query<{ day: string; count: number }>(
          `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COUNT(arl.account_id)::int AS count
           FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d(day)
           LEFT JOIN public.account_room_limits arl ON arl.created_at::date = d.day::date
           GROUP BY d.day ORDER BY d.day ASC`,
          [days],
        ),
      ]);

      const ps = plansSummaryRes.rows[0] ?? { total_plans: 0, active_plans: 0, inactive_plans: 0 };
      const acc = accountsSummaryRes.rows[0] ?? {
        total_accounts: 0,
        enabled_accounts: 0,
        disabled_accounts: 0,
        override_accounts: 0,
        total_rooms_used: 0,
        permanent_rooms_used: 0,
      };
      res.json({
        windowDays: days,
        plans: {
          total: ps.total_plans,
          active: ps.active_plans,
          inactive: ps.inactive_plans,
        },
        accounts: {
          total: acc.total_accounts,
          enabled: acc.enabled_accounts,
          disabled: acc.disabled_accounts,
          withOverrides: acc.override_accounts,
          roomsUsed: acc.total_rooms_used,
          permanentRoomsUsed: acc.permanent_rooms_used,
        },
        distribution: distRes.rows.map((r) => ({
          planId: r.plan_id,
          displayName: r.display_name,
          isActive: r.is_active,
          isDefault: r.is_default,
          accountCount: r.account_count,
          enabledCount: r.enabled_count,
          roomsUsed: r.rooms_used,
          permanentUsed: r.permanent_used,
        })),
        recentAssignments: recentRes.rows,
        dailySignups: seriesRes.rows,
      });
    } catch (err) {
      console.error("[Admin] Subscriptions summary error:", err);
      res.status(500).json({ error: "Failed to load subscriptions summary" });
    }
  });

  router.get("/api/admin/subscriptions/plans", requirePerm("subscriptions:read"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    try {
      const plans = await getOrFetch(
        "admin:plans:v1",
        async () => {
          const plansRes = await pool.query(`
            SELECT sp.*,
                   (SELECT COUNT(*)::int FROM public.account_room_limits arl WHERE arl.plan_id = sp.id) AS account_count
            FROM public.subscription_plans sp
            ORDER BY sp.is_default DESC, sp.max_total_rooms ASC
          `);
          return plansRes.rows;
        },
        { l1TtlMs: 30_000, l2TtlSec: 300, feature: "admin_plans" },
      );
      res.json({ plans });
    } catch (err) {
      console.error("[Admin] Plans list error:", err);
      res.status(500).json({ error: "Failed to load subscription plans" });
    }
  });

  router.post("/api/admin/subscriptions/plans", requirePerm("subscriptions:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, [
      "id",
      "display_name",
      "description",
      "max_total_rooms",
      "max_watch_rooms",
      "max_permanent_rooms",
      "max_participant_capacity",
      "max_room_duration_hours",
      "is_active",
    ])) {
      return;
    }
    const body = req.body || {};
    const rawId = typeof body.id === "string" ? body.id.trim().toLowerCase() : "";
    const displayName = typeof body.display_name === "string" ? body.display_name.trim().slice(0, 80) : "";
    const description = typeof body.description === "string" ? body.description.trim().slice(0, 280) : null;
    if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(rawId)) {
      res.status(400).json({ error: "Plan code must be 2–40 lowercase letters, numbers, hyphens, or underscores" });
      return;
    }
    if (displayName.length < 2) {
      res.status(400).json({ error: "Plan name must be at least 2 characters" });
      return;
    }
    let maxTotal: number | null | undefined;
    let maxWatch: number | null | undefined;
    let maxPerm: number | null | undefined;
    let maxCap: number | null | undefined;
    let maxDur: number | null | undefined;
    try {
      maxTotal = parseOptionalBoundedInt(body.max_total_rooms, 0, 500);
      maxWatch = parseOptionalBoundedInt(body.max_watch_rooms, 0, 500);
      maxPerm = parseOptionalBoundedInt(body.max_permanent_rooms, 0, 500);
      maxCap = parseOptionalBoundedInt(body.max_participant_capacity, 2, 100);
      maxDur = parseOptionalBoundedInt(body.max_room_duration_hours, 1, 168);
    } catch {
      res.status(400).json({ error: "One or more plan limits are out of range" });
      return;
    }
    if (maxTotal == null || maxWatch == null || maxPerm == null || maxCap == null || maxDur == null) {
      res.status(400).json({ error: "All plan limits are required" });
      return;
    }
    const isActive = body.is_active === undefined ? true : Boolean(body.is_active);

    try {
      const exists = await pool.query(`SELECT id FROM public.subscription_plans WHERE id = $1 LIMIT 1`, [rawId]);
      if (exists.rows.length > 0) {
        res.status(409).json({ error: "A plan with this code already exists" });
        return;
      }
      const inserted = await pool.query(
        `INSERT INTO public.subscription_plans
           (id, display_name, description, is_default, is_active,
            max_total_rooms, max_watch_rooms, max_permanent_rooms,
            max_participant_capacity, max_room_duration_hours)
         VALUES ($1, $2, $3, false, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [rawId, displayName, description, isActive, maxTotal, maxWatch, maxPerm, maxCap, maxDur],
      );
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "subscription_plan.created",
        targetType: "subscription_plan",
        targetId: rawId,
        afterState: inserted.rows[0],
        req,
      });
      res.status(201).json({ success: true, plan: inserted.rows[0] });
    } catch (err) {
      console.error("[Admin] Plan create error:", err);
      res.status(500).json({ error: "Failed to create plan" });
    }
  });

  router.patch("/api/admin/subscriptions/plans/:id", requirePerm("subscriptions:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!SAFE_KEY_RE.test(id)) {
      res.status(400).json({ error: "Invalid plan code" });
      return;
    }
    if (rejectUnexpectedBodyKeys(req, res, [
      "display_name",
      "description",
      "max_total_rooms",
      "max_watch_rooms",
      "max_permanent_rooms",
      "max_participant_capacity",
      "max_room_duration_hours",
      "is_active",
    ])) {
      return;
    }
    const body = req.body || {};
    let maxTotal: number | null | undefined;
    let maxWatch: number | null | undefined;
    let maxPerm: number | null | undefined;
    let maxCap: number | null | undefined;
    let maxDur: number | null | undefined;
    try {
      maxTotal = parseOptionalBoundedInt(body.max_total_rooms, 0, 500);
      maxWatch = parseOptionalBoundedInt(body.max_watch_rooms, 0, 500);
      maxPerm = parseOptionalBoundedInt(body.max_permanent_rooms, 0, 500);
      maxCap = parseOptionalBoundedInt(body.max_participant_capacity, 2, 100);
      maxDur = parseOptionalBoundedInt(body.max_room_duration_hours, 1, 168);
    } catch {
      res.status(400).json({ error: "One or more plan limits are out of range" });
      return;
    }

    try {
      const beforeRes = await pool.query(`SELECT * FROM public.subscription_plans WHERE id = $1 LIMIT 1`, [id]);
      if (beforeRes.rows.length === 0) {
        res.status(404).json({ error: "Plan not found" });
        return;
      }
      const existing = beforeRes.rows[0];
      const nextActive = typeof body.is_active === "boolean" ? body.is_active : existing.is_active;
      if (existing.is_default && !nextActive) {
        res.status(409).json({ error: "The default plan cannot be deactivated" });
        return;
      }
      const nextName = typeof body.display_name === "string" && body.display_name.trim().length >= 2
        ? body.display_name.trim().slice(0, 80)
        : existing.display_name;
      const nextDesc = body.description === undefined
        ? existing.description
        : (typeof body.description === "string" ? body.description.trim().slice(0, 280) || null : null);

      const updated = await pool.query(
        `UPDATE public.subscription_plans
         SET display_name = $1,
             description = $2,
             is_active = $3,
             max_total_rooms = COALESCE($4::int, max_total_rooms),
             max_watch_rooms = COALESCE($5::int, max_watch_rooms),
             max_permanent_rooms = COALESCE($6::int, max_permanent_rooms),
             max_participant_capacity = COALESCE($7::int, max_participant_capacity),
             max_room_duration_hours = COALESCE($8::int, max_room_duration_hours),
             updated_at = clock_timestamp()
         WHERE id = $9
         RETURNING *`,
        [
          nextName,
          nextDesc,
          nextActive,
          maxTotal ?? null,
          maxWatch ?? null,
          maxPerm ?? null,
          maxCap ?? null,
          maxDur ?? null,
          id,
        ],
      );
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "subscription_plan.updated",
        targetType: "subscription_plan",
        targetId: id,
        beforeState: existing,
        afterState: updated.rows[0],
        req,
      });
      res.json({ success: true, plan: updated.rows[0] });
    } catch (err) {
      console.error("[Admin] Plan update error:", err);
      res.status(500).json({ error: "Failed to update plan" });
    }
  });

  router.get("/api/admin/subscriptions/accounts", requirePerm("subscriptions:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { page, limit, offset } = parsePagination(req.query);
    const rawPlanId = typeof req.query.planId === "string" ? req.query.planId.trim().slice(0, 64) : "";
    const planId = rawPlanId && SAFE_KEY_RE.test(rawPlanId) ? rawPlanId : null;
    const overridesOnly = req.query.overrides === "true";
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const likePattern = search ? `%${search}%` : null;

    const whereSql = `
      ($1::text IS NULL OR arl.plan_id = $1)
      AND ($2::boolean = false OR (
        arl.override_total_rooms IS NOT NULL
        OR arl.override_watch_rooms IS NOT NULL
        OR arl.override_permanent_rooms IS NOT NULL
        OR arl.override_participant_capacity IS NOT NULL
        OR arl.override_room_duration_hours IS NOT NULL
      ))
      AND ($3::text IS NULL
           OR COALESCE(u.email, '') ILIKE $3
           OR COALESCE(p.username, '') ILIKE $3
           OR COALESCE(p.display_name, '') ILIKE $3)
    `;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM public.account_room_limits arl
         LEFT JOIN public.profiles p ON p.id = arl.account_id
         LEFT JOIN ${getAuthSql().table} u ON u.id = arl.account_id
         WHERE ${whereSql}`,
        [planId, overridesOnly, likePattern],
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
         WHERE ${whereSql}
         ORDER BY arl.updated_at DESC
         LIMIT $4 OFFSET $5`,
        [planId, overridesOnly, likePattern, limit, offset],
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
    const policy = await getPlatformSettings(pool);
    if (policy.require_reason_for_sensitive_actions && cleanReason.length < 3) {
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
  router.get("/api/admin/emails/summary", requirePerm("emails:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const rawDays = Number(req.query.days);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(7, Math.floor(rawDays))) : 30;

    try {
      const [statusRes, profileRes, suppressionsRes, metricsRes, dailyTrendRes, templateCountsRes, registryRes] = await Promise.all([
        pool.query(`SELECT status, COUNT(*)::int AS count FROM public.email_outbox GROUP BY status`),
        pool.query(`SELECT COALESCE(delivery_profile, 'default') AS profile, status, COUNT(*)::int AS count FROM public.email_outbox GROUP BY 1, 2 ORDER BY 1, 2`),
        pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM public.email_delivery_suppressions`),
        pool.query<{
          total: number;
          sent: number;
          delivered: number;
          bounced: number;
          complaints: number;
          failed: number;
          pending: number;
          processing: number;
          sent_today: number;
        }>(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE UPPER(status) = 'SENT')::int AS sent,
            COUNT(*) FILTER (WHERE delivered_at IS NOT NULL OR LOWER(COALESCE(provider_delivery_status, '')) = 'delivered')::int AS delivered,
            COUNT(*) FILTER (WHERE bounced_at IS NOT NULL OR LOWER(COALESCE(provider_delivery_status, '')) = 'bounced')::int AS bounced,
            COUNT(*) FILTER (WHERE complained_at IS NOT NULL OR LOWER(COALESCE(provider_delivery_status, '')) = 'complained')::int AS complaints,
            COUNT(*) FILTER (WHERE UPPER(status) = 'FAILED')::int AS failed,
            COUNT(*) FILTER (WHERE UPPER(status) IN ('PENDING', 'RETRY'))::int AS pending,
            COUNT(*) FILTER (WHERE UPPER(status) = 'PROCESSING')::int AS processing,
            COUNT(*) FILTER (WHERE sent_at::date = current_date)::int AS sent_today
          FROM public.email_outbox
        `),
        pool.query<{ day: string; sent: number; delivered: number; failed: number }>(
          `SELECT
             to_char(d.day, 'YYYY-MM-DD') AS day,
             COUNT(eo.id) FILTER (WHERE UPPER(eo.status) = 'SENT')::int AS sent,
             COUNT(eo.id) FILTER (WHERE eo.delivered_at IS NOT NULL OR LOWER(COALESCE(eo.provider_delivery_status, '')) = 'delivered')::int AS delivered,
             COUNT(eo.id) FILTER (WHERE UPPER(eo.status) = 'FAILED')::int AS failed
           FROM generate_series(current_date - ($1::int - 1), current_date, interval '1 day') AS d(day)
           LEFT JOIN public.email_outbox eo ON eo.created_at::date = d.day::date
           GROUP BY d.day ORDER BY d.day ASC`,
          [days],
        ),
        pool.query<{ template_key: string; delivery_profile: string | null; count: number; sent_count: number; failed_count: number }>(`
          SELECT
            template_key,
            delivery_profile,
            COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE UPPER(status) = 'SENT')::int AS sent_count,
            COUNT(*) FILTER (WHERE UPPER(status) = 'FAILED')::int AS failed_count
          FROM public.email_outbox
          GROUP BY template_key, delivery_profile
          ORDER BY count DESC
        `),
        pool.query<{ type: string; description: string | null; category: string | null; email_eligible: boolean; in_app_eligible: boolean }>(`
          SELECT type, description, category, email_eligible, in_app_eligible
          FROM public.notification_type_registry
          ORDER BY category ASC, type ASC
        `).catch(() => ({ rows: [] as Array<{ type: string; description: string | null; category: string | null; email_eligible: boolean; in_app_eligible: boolean }> })),
      ]);

      const categoryTotals = new Map<string, number>();
      for (const row of templateCountsRes.rows) {
        const cat = classifyEmailCategory(row.template_key, row.delivery_profile);
        categoryTotals.set(cat, (categoryTotals.get(cat) ?? 0) + row.count);
      }
      const byCategory = Array.from(categoryTotals.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count);

      let serviceHealth: { status: string; latencyMs: number | null; checkedAt: string } = {
        status: config.EMAIL_SERVICE_URL ? "unknown" : "unconfigured",
        latencyMs: null,
        checkedAt: new Date().toISOString(),
      };
      if (config.EMAIL_SERVICE_URL) {
        const healthUrl = `${config.EMAIL_SERVICE_URL.replace(/\/+$/, "")}/healthz`;
        const start = Date.now();
        try {
          const fetcher = options.emailServiceHealthFetcher ?? (async (url: string) => {
            const resp = await fetch(url, { signal: AbortSignal.timeout(3500) });
            const body = await resp.json().catch(() => ({}));
            return { ok: resp.ok, status: resp.status, body };
          });
          const r = await fetcher(healthUrl);
          serviceHealth = {
            status: r.ok ? "healthy" : "degraded",
            latencyMs: Date.now() - start,
            checkedAt: new Date().toISOString(),
          };
        } catch {
          serviceHealth = {
            status: "unreachable",
            latencyMs: Date.now() - start,
            checkedAt: new Date().toISOString(),
          };
        }
      }

      res.json({
        windowDays: days,
        byStatus: statusRes.rows,
        byProfile: profileRes.rows,
        suppressionsCount: Number(suppressionsRes.rows[0]?.total) || 0,
        metrics: metricsRes.rows[0] ?? {
          total: 0,
          sent: 0,
          delivered: 0,
          bounced: 0,
          complaints: 0,
          failed: 0,
          pending: 0,
          processing: 0,
          sent_today: 0,
        },
        dailyTrend: dailyTrendRes.rows,
        byCategory,
        templates: templateCountsRes.rows.map((t) => ({
          templateKey: t.template_key,
          category: classifyEmailCategory(t.template_key, t.delivery_profile),
          count: t.count,
          sentCount: t.sent_count,
          failedCount: t.failed_count,
        })),
        notificationTypes: registryRes.rows,
        serviceHealth,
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
    const template = typeof req.query.template === "string" && SAFE_KEY_RE.test(req.query.template.trim())
      ? req.query.template.trim().slice(0, 80)
      : null;
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const likePattern = search ? `%${search}%` : null;

    const whereSql = `
      ($1::text IS NULL OR UPPER(status) = $1)
      AND ($2::text IS NULL OR template_key = $2)
      AND ($3::text IS NULL
           OR id::text ILIKE $3
           OR template_key ILIKE $3
           OR COALESCE(last_error_code, '') ILIKE $3
           OR COALESCE(provider_message_id, '') ILIKE $3)
    `;

    try {
      const countRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM public.email_outbox WHERE ${whereSql}`,
        [status, template, likePattern],
      );
      const total = Number(countRes.rows[0]?.total) || 0;
      const itemsRes = await pool.query(
        `SELECT id, notification_id, user_id, template_key, delivery_profile, recipient_email, status,
                attempt_count, last_error_code, provider, provider_message_id,
                provider_delivery_status, dispatch_started_at, last_attempt_at,
                sent_at, delivered_at, bounced_at, complained_at, created_at, updated_at
         FROM public.email_outbox
         WHERE ${whereSql}
         ORDER BY created_at DESC
         LIMIT $4 OFFSET $5`,
        [status, template, likePattern, limit, offset],
      );
      res.json({
        items: itemsRes.rows.map((row) => {
          const { recipient_email, ...rest } = row;
          return {
            ...rest,
            category: classifyEmailCategory(row.template_key, row.delivery_profile),
            recipient_hint: maskEmailAddress(recipient_email),
          };
        }),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    } catch (err) {
      console.error("[Admin] Email outbox list error:", err);
      res.status(500).json({ error: "Failed to load email outbox" });
    }
  });

  router.get("/api/admin/emails/outbox/:id", requirePerm("emails:read"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: "Invalid message ID" });
      return;
    }
    try {
      const rowRes = await pool.query(
        `SELECT id, notification_id, user_id, template_key, delivery_profile, recipient_email, status,
                attempt_count, last_error_code, provider_message_id,
                provider_delivery_status, dispatch_started_at, last_attempt_at,
                sent_at, delivered_at, bounced_at, complained_at, created_at, updated_at
         FROM public.email_outbox
         WHERE id = $1::uuid
         LIMIT 1`,
        [id],
      );
      if (rowRes.rows.length === 0) {
        res.status(404).json({ error: "Email message not found" });
        return;
      }
      const { recipient_email, ...rest } = rowRes.rows[0];
      res.json({
        message: {
          ...rest,
          category: classifyEmailCategory(rest.template_key, rest.delivery_profile),
          recipient_hint: maskEmailAddress(recipient_email),
        },
      });
    } catch (err) {
      console.error("[Admin] Email detail error:", err);
      res.status(500).json({ error: "Failed to load email details" });
    }
  });

  router.post("/api/admin/emails/outbox/bulk-retry", requirePerm("emails:write"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, ["ids"])) {
      return;
    }
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50) {
      res.status(400).json({ error: "Select between 1 and 50 failed emails" });
      return;
    }
    const validIds = Array.from(new Set(ids.filter((item): item is string => typeof item === "string" && UUID_RE.test(item))));
    if (validIds.length === 0) {
      res.status(400).json({ error: "No valid email IDs provided" });
      return;
    }
    try {
      const updated = await pool.query<{ id: string }>(
        `UPDATE public.email_outbox
         SET status = 'PENDING',
             available_at = clock_timestamp(),
             locked_at = NULL,
             locked_by = NULL,
             last_error_code = NULL,
             updated_at = clock_timestamp()
         WHERE id = ANY($1::uuid[]) AND UPPER(status) = 'FAILED'
         RETURNING id`,
        [validIds],
      );
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "email_outbox.bulk_retried",
        targetType: "email_outbox",
        targetId: validIds[0],
        afterState: { count: updated.rows.length, ids: updated.rows.map((r) => r.id) },
        req,
      });
      res.json({ success: true, retriedCount: updated.rows.length });
    } catch (err) {
      console.error("[Admin] Bulk email retry error:", err);
      res.status(500).json({ error: "Failed to retry selected emails" });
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
    let cachedHealth = l1Cache.get<Record<string, unknown>>("admin:system:health:v1");
    if (!cachedHealth && redisEdge.isAvailable()) {
      cachedHealth = (await redisEdge.get<Record<string, unknown>>("admin:system:health:v1")) ?? undefined;
      if (cachedHealth) {
        l1Cache.set("admin:system:health:v1", cachedHealth, 4_000);
        RedisMetrics.recordCacheHit("admin_health");
      }
    }
    if (cachedHealth) {
      res.json(cachedHealth);
      return;
    }
    const uniqueRooms = Array.from(new Set(rooms.values()));
    let liveParticipants = 0;
    let screenShares = 0;
    for (const room of uniqueRooms) {
      if (Array.isArray(room.roster)) {
        for (const p of room.roster) {
          if (p.isScreenShare) screenShares += 1;
          else liveParticipants += 1;
        }
      }
    }

    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const loadAvg = os.loadavg();
    const procMem = process.memoryUsage();
    const resources = sampleProcessResourceStats();

    const checks: Record<string, unknown> = {
      checkedAt: new Date().toISOString(),
      api: { status: "healthy", uptimeSeconds: Math.floor(process.uptime()), nodeVersion: process.version },
      memory: {
        ...procMem,
        heapLimit: resources.heapLimitBytes,
      },
      system: {
        cpuCount: os.cpus().length || 1,
        effectiveCpuCores: resources.cpuCores,
        processCpuPct: resources.cpuPct,
        loadAvg1m: Math.round((loadAvg[0] ?? 0) * 100) / 100,
        loadAvg5m: Math.round((loadAvg[1] ?? 0) * 100) / 100,
        totalMemBytes: resources.containerScoped ? resources.limitMemBytes : totalMemBytes,
        freeMemBytes: resources.containerScoped ? resources.freeMemBytes : freeMemBytes,
        usedMemBytes: resources.usedMemBytes,
        usedMemPct: resources.usedMemPct,
        containerScoped: resources.containerScoped,
      },
      realtime: {
        liveRooms: uniqueRooms.length,
        liveParticipants,
        screenShares,
        activeSessions: 0,
        activeUsers24h: 0,
      },
      apiMetrics: await getApiMetricsSnapshotAsync(),
      turn: {
        status: config.TURN_HOST && config.TURN_SHARED_SECRET ? "relay" : "stun_only",
        configured: Boolean(config.TURN_HOST && config.TURN_SHARED_SECRET),
      },
      roomsInMemory: uniqueRooms.length,
      recentEvents: [],
    };

    // Database check + live activity counts + recent events
    if (db) {
      const dbStart = Date.now();
      try {
        const dbRes = await db.query(
          `SELECT current_setting('server_version') AS version,
                  pg_database_size(current_database()) AS db_bytes,
                  (SELECT COUNT(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections,
                  (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_schema IN ('public', 'app_auth')) AS table_count,
                  (SELECT COUNT(*)::int FROM public.active_user WHERE "lastActiveTime" >= clock_timestamp() - interval '24 hours') AS active_users_24h,
                  ${getAuthSql().isCustom ? `(SELECT COUNT(*)::int FROM app_auth.user_sessions WHERE revoked_at IS NULL AND idle_expires_at > clock_timestamp())` : `0`} AS active_sessions`,
        );
        let cronJobs: unknown[] = [];
        try {
          const cronRes = await db.query(`SELECT jobid, jobname, schedule, active FROM cron.job ORDER BY jobid`);
          cronJobs = cronRes.rows;
        } catch {
          cronJobs = [];
        }
        let recentEvents: unknown[] = [];
        try {
          const evRes = await db.query(`
            (SELECT id::text, 'admin' AS source, action AS event, actor_label AS detail, 'success' AS status, created_at::text
             FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 8)
            UNION ALL
            (SELECT id::text, 'rooms' AS source, event, COALESCE(reason, "newStatus", 'Room update') AS detail, 'info' AS status, "timestamp"::text AS created_at
             FROM public.room_lifecycle_events ORDER BY "timestamp" DESC LIMIT 6)
            ORDER BY created_at DESC LIMIT 10
          `);
          recentEvents = evRes.rows;
        } catch {
          recentEvents = [];
        }
        checks.database = {
          status: "healthy",
          latencyMs: Date.now() - dbStart,
          version: dbRes.rows[0]?.version,
          sizeBytes: Number(dbRes.rows[0]?.db_bytes) || 0,
          connections: Number(dbRes.rows[0]?.connections) || 0,
          tableCount: Number(dbRes.rows[0]?.table_count) || 0,
          cronJobs,
        };
        checks.realtime = {
          liveRooms: uniqueRooms.length,
          liveParticipants,
          screenShares,
          activeSessions: Number(dbRes.rows[0]?.active_sessions) || 0,
          activeUsers24h: Number(dbRes.rows[0]?.active_users_24h) || 0,
        };
        checks.recentEvents = recentEvents;
      } catch (err) {
        checks.database = { status: "degraded", error: err instanceof Error ? err.message : "Check failed" };
      }
    } else {
      checks.database = { status: "unconfigured" };
    }

    // Cache services check — live PING probe with measured latency (deduplicated for shared 2-Redis topology).
    const probeRedisPing = async (managed: typeof coreRedis): Promise<{ status: string; latencyMs: number | null }> => {
      if (!managed.client) return { status: "unconfigured", latencyMs: null };
      if (managed.client.status !== "ready") return { status: managed.client.status, latencyMs: null };
      const start = Date.now();
      try {
        await Promise.race([
          managed.client.ping(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Ping timeout")), 2000)),
        ]);
        return { status: "ready", latencyMs: Date.now() - start };
      } catch {
        return { status: "unreachable", latencyMs: Date.now() - start };
      }
    };

    const activeSecurityClient = securityRedis.client ? securityRedis : coreRedis;
    const probeResults = new Map<typeof coreRedis, Promise<{ status: string; latencyMs: number | null }>>();
    const getProbe = (managed: typeof coreRedis) => {
      let existing = probeResults.get(managed);
      if (!existing) {
        existing = probeRedisPing(managed);
        probeResults.set(managed, existing);
      }
      return existing;
    };

    const [coreProbe, edgeProbe, metricsProbe, securityProbe] = await Promise.all([
      getProbe(coreRedis),
      getProbe(edgeRedis),
      getProbe(metricsRedis),
      getProbe(activeSecurityClient),
    ]);

    checks.redis = {
      core: coreProbe.status,
      edge: edgeProbe.status,
      metrics: metricsProbe.status,
      security: activeSecurityClient.client ? securityProbe.status : "unconfigured",
      latencies: {
        core: coreProbe.latencyMs,
        edge: edgeProbe.latencyMs,
        metrics: metricsProbe.latencyMs,
        security: activeSecurityClient.client ? securityProbe.latencyMs : null,
      },
      shared: {
        metricsSharesEdge: metricsRedis === edgeRedis,
        securitySharesCore: activeSecurityClient === coreRedis,
      },
      snapshot: RedisMetrics.getSnapshot(),
    };

    // Remote email service /healthz check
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

    void setCacheKey("admin:system:health:v1", checks, { l1TtlMs: 4_000, l2TtlSec: 10 });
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
    const isCustom = getAuthSql().isCustom;

    try {
      const membersRes = await pool.query(`
        SELECT am.user_id, u.email, p.username, p.display_name, am.role,
               am.granted_by, am.granted_at, am.revoked_at, am.notes,
               ${isCustom
                 ? `(SELECT COUNT(*)::int FROM app_auth.user_authenticators ua WHERE ua.user_id = am.user_id AND ua.kind = 'totp' AND ua.verified_at IS NOT NULL AND ua.revoked_at IS NULL) > 0 AS mfa_enabled,
                    (SELECT COUNT(*)::int FROM app_auth.user_sessions s WHERE s.user_id = am.user_id AND s.audience = 'admin' AND s.revoked_at IS NULL AND s.idle_expires_at > clock_timestamp()) AS active_sessions,
                    (SELECT MAX(s.last_seen_at) FROM app_auth.user_sessions s WHERE s.user_id = am.user_id AND s.audience = 'admin') AS last_seen_at`
                 : `false AS mfa_enabled, 0::int AS active_sessions, u.last_sign_in_at AS last_seen_at`}
        FROM public.admin_members am
        LEFT JOIN ${getAuthSql().table} u ON u.id = am.user_id
        LEFT JOIN public.profiles p ON p.id = am.user_id
        ORDER BY (CASE WHEN am.revoked_at IS NULL THEN 0 ELSE 1 END), am.granted_at ASC
      `);

      let sessions: unknown[] = [];
      let recentActivity: unknown[] = [];
      if (isCustom) {
        try {
          const sessRes = await pool.query(`
            SELECT s.id, s.user_id, u.email, p.display_name, p.username, am.role,
                   s.ip_address, s.user_agent, s.created_at, s.last_seen_at, s.idle_expires_at
            FROM app_auth.user_sessions s
            JOIN public.admin_members am ON am.user_id = s.user_id AND am.revoked_at IS NULL
            LEFT JOIN app_auth.users u ON u.id = s.user_id
            LEFT JOIN public.profiles p ON p.id = s.user_id
            WHERE s.audience = 'admin'
              AND s.revoked_at IS NULL
              AND s.idle_expires_at > clock_timestamp()
            ORDER BY s.last_seen_at DESC NULLS LAST
            LIMIT 50
          `);
          sessions = sessRes.rows;
        } catch {
          sessions = [];
        }
      }

      try {
        const actRes = await pool.query(`
          (SELECT id::text, 'audit' AS kind, action AS title, actor_label AS actor, reason AS detail, created_at::text
           FROM public.admin_audit_logs
           WHERE target_type = 'admin_member' OR action LIKE 'admin%'
           ORDER BY created_at DESC LIMIT 8)
          ${isCustom ? `
          UNION ALL
          (SELECT ae.id::text, 'session' AS kind, ae.event_type AS title,
                  COALESCE(NULLIF(p.display_name, ''), NULLIF(p.username, ''), u.email, 'Administrator') AS actor,
                  NULL::text AS detail, ae.created_at::text
           FROM app_auth.auth_events ae
           LEFT JOIN app_auth.users u ON u.id = ae.user_id
           LEFT JOIN public.profiles p ON p.id = ae.user_id
           WHERE ae.audience = 'admin'
           ORDER BY ae.created_at DESC LIMIT 8)` : ""}
          ORDER BY created_at DESC LIMIT 12
        `);
        recentActivity = actRes.rows;
      } catch {
        recentActivity = [];
      }

      const activeMembers = membersRes.rows.filter((m) => !m.revoked_at);
      const mfaEnabledCount = activeMembers.filter((m) => Boolean(m.mfa_enabled)).length;
      const totalActiveSessions = activeMembers.reduce((sum, m) => sum + (Number(m.active_sessions) || 0), 0);
      const allPerms = new Set<string>();
      for (const perms of Object.values(ROLE_PERMISSIONS)) {
        for (const p of perms) allPerms.add(p);
      }

      const platformCfg = await getPlatformSettings(pool);
      res.json({
        roles: ADMIN_ROLES,
        rolePermissions: ROLE_PERMISSIONS,
        members: membersRes.rows,
        sessions,
        recentActivity,
        summary: {
          totalAdmins: membersRes.rows.length,
          activeAdmins: activeMembers.length,
          revokedAdmins: membersRes.rows.length - activeMembers.length,
          rolesCount: ADMIN_ROLES.length,
          permissionsCount: allPerms.size,
          activeSessions: totalActiveSessions,
          mfaEnabledCount,
          compliancePct: activeMembers.length > 0 ? Math.round((mfaEnabledCount / activeMembers.length) * 100) : 100,
        },
        policyConfig: {
          require_reason_for_sensitive_actions: platformCfg.require_reason_for_sensitive_actions,
          max_admin_concurrent_sessions: platformCfg.max_admin_concurrent_sessions,
          admin_ip_allowlist: platformCfg.admin_ip_allowlist,
        },
        policies: [
          { id: "verified_email", label: "Verified Email Required", description: "Only accounts with verified email addresses can access admin tools.", enforced: true },
          { id: "admin_mfa", label: "Two-Step Verification for Admins", description: "Administrators must verify with an authenticator app on sign-in.", enforced: true },
          { id: "role_access", label: "Role-Based Access Enforcement", description: "Every action is checked against the assigned role on the server.", enforced: true },
          { id: "last_owner", label: "Last Super Admin Protected", description: "The final active Super Administrator cannot be demoted or removed.", enforced: true },
          { id: "audit_trail", label: "Activity History Recorded", description: "Role changes, revocations, and sensitive actions are logged automatically.", enforced: true },
        ],
      });
    } catch (err) {
      console.error("[Admin] Access members list error:", err);
      res.status(500).json({ error: "Failed to load admin members" });
    }
  });

  router.delete("/api/admin/access/sessions/:sessionId", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (!getAuthSql().isCustom) {
      res.status(409).json({ error: "Session revocation is not available in this mode" });
      return;
    }
    const { sessionId } = req.params;
    if (!UUID_RE.test(sessionId)) {
      res.status(400).json({ error: "Invalid session ID" });
      return;
    }
    try {
      const revoked = await pool.query(
        `UPDATE app_auth.user_sessions
         SET revoked_at = clock_timestamp(), revoked_reason = 'admin_revoked'
         WHERE id = $1::uuid AND audience = 'admin' AND revoked_at IS NULL
         RETURNING id, user_id`,
        [sessionId],
      );
      if (revoked.rows.length === 0) {
        res.status(404).json({ error: "Active session not found" });
        return;
      }
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "admin_session.revoked",
        targetType: "admin_member",
        targetId: revoked.rows[0].user_id,
        afterState: { sessionId },
        req,
      });
      disconnectAdminUser(revoked.rows[0].user_id, "session_revoked");
      emitAdminTopics(["access", "audit", "system", "settings"]);
      res.json({ success: true });
    } catch (err) {
      console.error("[Admin] Revoke admin session error:", err);
      res.status(500).json({ error: "Failed to revoke session" });
    }
  });

  router.post("/api/admin/access/members", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, ["email", "userId", "role", "notes"])) {
      return;
    }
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
    if (rejectUnexpectedBodyKeys(req, res, ["role", "notes"])) {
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
      disconnectAdminUser(userId, "access_revoked");
      emitAdminTopics(["access", "audit", "settings"]);

      res.json({ success: true });
    } catch (err) {
      if (client) await client.query("ROLLBACK").catch(() => undefined);
      console.error("[Admin] Revoke admin member error:", err);
      res.status(500).json({ error: "Failed to revoke admin member" });
    } finally {
      if (client) client.release();
    }
  });

  router.patch("/api/admin/access/policies", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, [
      "require_reason_for_sensitive_actions",
      "max_admin_concurrent_sessions",
      "admin_ip_allowlist",
    ])) {
      return;
    }
    const body = req.body || {};
    const current = await getPlatformSettings(pool);
    const requireReason = typeof body.require_reason_for_sensitive_actions === "boolean"
      ? body.require_reason_for_sensitive_actions
      : current.require_reason_for_sensitive_actions;
    let maxSessions = current.max_admin_concurrent_sessions;
    if (body.max_admin_concurrent_sessions !== undefined) {
      const n = Number(body.max_admin_concurrent_sessions);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        res.status(400).json({ error: "Max concurrent sessions must be between 1 and 20" });
        return;
      }
      maxSessions = n;
    }
    let ipList = current.admin_ip_allowlist;
    if (body.admin_ip_allowlist !== undefined) {
      if (!Array.isArray(body.admin_ip_allowlist) || body.admin_ip_allowlist.length > 50) {
        res.status(400).json({ error: "Provide up to 50 IP addresses or CIDR ranges" });
        return;
      }
      const cleaned: string[] = Array.from(new Set(
        body.admin_ip_allowlist
          .map((item: unknown) => (typeof item === "string" ? item.trim() : ""))
          .filter((ip: string): ip is string => Boolean(ip)),
      ));
      if (cleaned.some((ip) => !IP_OR_CIDR_RE.test(ip))) {
        res.status(400).json({ error: "One or more IP addresses are invalid" });
        return;
      }
      ipList = cleaned;
    }

    try {
      const updated = await pool.query(
        `UPDATE public.platform_settings
         SET require_reason_for_sensitive_actions = $1,
             max_admin_concurrent_sessions = $2,
             admin_ip_allowlist = $3::text[],
             updated_at = clock_timestamp(),
             updated_by = $4::uuid
         WHERE id = 1
         RETURNING platform_name, platform_tagline, support_email, default_language, timezone,
                   maintenance_mode, allow_new_registrations, allow_room_creation, allow_public_rooms,
                   max_upload_size_mb, allow_youtube, allow_direct_links, allow_file_uploads,
                   enable_room_chat, enable_reactions,
                   require_reason_for_sensitive_actions, max_admin_concurrent_sessions, admin_ip_allowlist,
                   updated_at::text`,
        [requireReason, maxSessions, ipList, req.admin!.userId],
      );
      const next = updated.rows[0];
      if (next) setPlatformSettingsCache(next);
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "access_policies.updated",
        targetType: "platform_settings",
        targetId: "1",
        beforeState: {
          require_reason_for_sensitive_actions: current.require_reason_for_sensitive_actions,
          max_admin_concurrent_sessions: current.max_admin_concurrent_sessions,
          admin_ip_allowlist: current.admin_ip_allowlist,
        },
        afterState: {
          require_reason_for_sensitive_actions: requireReason,
          max_admin_concurrent_sessions: maxSessions,
          admin_ip_allowlist: ipList,
        },
        req,
      });
      emitAdminTopics(["access", "settings", "audit"], "access_policies.updated");
      res.json({
        success: true,
        policyConfig: {
          require_reason_for_sensitive_actions: requireReason,
          max_admin_concurrent_sessions: maxSessions,
          admin_ip_allowlist: ipList,
        },
      });
    } catch (err) {
      console.error("[Admin] Access policy update error:", err);
      res.status(500).json({ error: "Failed to save access policies" });
    }
  });

  // ============================================================================
  // 12. SETTINGS & ACCOUNT SECURITY (REAL PERSISTED CONFIGURATION)
  // ============================================================================
  router.get("/api/public/settings", async (_req: Request, res: Response) => {
    const settings = await getPlatformSettings(db);
    res.json({
      platformName: settings.platform_name,
      platformTagline: settings.platform_tagline,
      defaultLanguage: settings.default_language,
      timezone: settings.timezone,
      maintenanceMode: settings.maintenance_mode,
      allowNewRegistrations: settings.allow_new_registrations,
      allowRoomCreation: settings.allow_room_creation,
      allowPublicRooms: settings.allow_public_rooms,
      maxUploadSizeMb: settings.max_upload_size_mb,
      allowYouTube: settings.allow_youtube,
      allowDirectLinks: settings.allow_direct_links,
      allowFileUploads: settings.allow_file_uploads,
      enableRoomChat: settings.enable_room_chat,
      enableReactions: settings.enable_reactions,
    });
  });

  // Personal account settings (strictly scoped to the authenticated admin — no platform config).
  router.get("/api/admin/account/settings", requirePerm(), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    const isCustom = getAuthSql().isCustom;
    const userId = req.admin!.userId;

    try {
      const [mfaRes, sessionsRes] = await Promise.all([
        isCustom
          ? pool.query<{ cnt: number }>(
            `SELECT COUNT(*)::int AS cnt FROM app_auth.user_authenticators
             WHERE user_id = $1::uuid AND kind = 'totp' AND verified_at IS NOT NULL AND revoked_at IS NULL`,
            [userId],
          )
          : Promise.resolve({ rows: [{ cnt: 0 }] }),
        isCustom
          ? pool.query(
            `SELECT id, ip_address, user_agent, created_at, last_seen_at, idle_expires_at
             FROM app_auth.user_sessions
             WHERE user_id = $1::uuid AND audience = 'admin' AND revoked_at IS NULL AND idle_expires_at > clock_timestamp()
             ORDER BY last_seen_at DESC NULLS LAST`,
            [userId],
          )
          : Promise.resolve({ rows: [] }),
      ]);

      const mfaCount = mfaRes.rows[0]?.cnt ?? 0;
      res.json({
        security: {
          mfaEnrolled: mfaCount > 0,
          mfaCount,
          activeSessionsCount: sessionsRes.rows.length,
          yourSessions: sessionsRes.rows,
        },
      });
    } catch (err) {
      console.error("[Admin] Account settings load error:", err);
      res.status(500).json({ error: "Failed to load account settings" });
    }
  });

  // Platform settings (requires access:manage — strictly isolated from personal account/session data).
  router.get("/api/admin/settings", requirePerm("access:manage"), async (_req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;

    try {
      const [platformSettings, planRes, countsRes, notifTypesRes] = await Promise.all([
        getPlatformSettings(pool),
        pool.query(`
          SELECT id, display_name, description, max_total_rooms, max_watch_rooms,
                 max_permanent_rooms, max_participant_capacity, max_room_duration_hours
          FROM public.subscription_plans
          WHERE is_default = true
          LIMIT 1
        `),
        pool.query<{ total_users: number; total_rooms: number; total_audit: number; active_announcements: number }>(`
          SELECT
            (SELECT COUNT(*)::int FROM ${getAuthSql().table}) AS total_users,
            (SELECT COUNT(*)::int FROM public.rooms) AS total_rooms,
            (SELECT COUNT(*)::int FROM public.admin_audit_logs) AS total_audit,
            (SELECT COUNT(*)::int FROM public.announcements WHERE is_active = true) AS active_announcements
        `),
        pool.query(`
          SELECT type, description, category, email_eligible, in_app_eligible
          FROM public.notification_type_registry
          ORDER BY category ASC, type ASC
        `).catch(() => ({ rows: [] })),
      ]);

      const defaultPlan = planRes.rows[0] ?? null;
      const counts = countsRes.rows[0] ?? { total_users: 0, total_rooms: 0, total_audit: 0, active_announcements: 0 };

      res.json({
        config: platformSettings,
        platform: {
          name: platformSettings.platform_name,
          tagline: platformSettings.platform_tagline,
          appUrl: config.APP_URL || "https://cowatch.grkone.in",
          supportEmail: platformSettings.support_email,
          defaultLanguage: platformSettings.default_language,
          timezone: platformSettings.timezone,
        },
        defaults: defaultPlan
          ? {
            planId: defaultPlan.id,
            planName: defaultPlan.display_name,
            maxTotalRooms: defaultPlan.max_total_rooms,
            maxWatchRooms: defaultPlan.max_watch_rooms,
            maxPermanentRooms: defaultPlan.max_permanent_rooms,
            maxParticipants: defaultPlan.max_participant_capacity,
            maxDurationHours: defaultPlan.max_room_duration_hours,
          }
          : null,
        status: {
          emailServiceConfigured: Boolean(config.EMAIL_SERVICE_URL),
          videoRelayConfigured: Boolean(config.TURN_HOST && config.TURN_SHARED_SECRET),
          activeAnnouncements: counts.active_announcements,
        },
        stats: {
          totalUsers: counts.total_users,
          totalRooms: counts.total_rooms,
          totalAuditEvents: counts.total_audit,
          notificationTypesCount: notifTypesRes.rows.length,
        },
        notificationTypes: notifTypesRes.rows,
      });
    } catch (err) {
      console.error("[Admin] Settings load error:", err);
      res.status(500).json({ error: "Failed to load settings" });
    }
  });

  router.put("/api/admin/settings", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (rejectUnexpectedBodyKeys(req, res, [
      "platform_name",
      "platform_tagline",
      "support_email",
      "default_language",
      "timezone",
      "maintenance_mode",
      "allow_new_registrations",
      "allow_room_creation",
      "allow_public_rooms",
      "max_upload_size_mb",
      "allow_youtube",
      "allow_direct_links",
      "allow_file_uploads",
      "enable_room_chat",
      "enable_reactions",
    ])) {
      return;
    }
    const b = req.body || {};
    const current = await getPlatformSettings(pool);

    const platformName = typeof b.platform_name === "string" ? b.platform_name.trim() : current.platform_name;
    if (platformName.length < 1 || platformName.length > 60) {
      res.status(400).json({ error: "Platform name must be between 1 and 60 characters" });
      return;
    }
    const tagline = typeof b.platform_tagline === "string" ? b.platform_tagline.trim().slice(0, 140) : current.platform_tagline;
    const supportEmail = typeof b.support_email === "string" ? b.support_email.trim().slice(0, 160) : current.support_email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
      res.status(400).json({ error: "Enter a valid support email address" });
      return;
    }
    const defaultLanguage = typeof b.default_language === "string" ? b.default_language.trim() : current.default_language;
    if (!ALLOWED_LANGUAGES.has(defaultLanguage)) {
      res.status(400).json({ error: "Unsupported language selected" });
      return;
    }
    const timezone = typeof b.timezone === "string" ? b.timezone.trim().slice(0, 64) : current.timezone;
    if (!timezone) {
      res.status(400).json({ error: "Select a timezone" });
      return;
    }
    const maxUploadMb = b.max_upload_size_mb !== undefined ? Number(b.max_upload_size_mb) : current.max_upload_size_mb;
    if (!Number.isInteger(maxUploadMb) || maxUploadMb < 1 || maxUploadMb > 500) {
      res.status(400).json({ error: "Max upload size must be between 1 and 500 MB" });
      return;
    }
    const boolField = (val: unknown, fallback: boolean) => (typeof val === "boolean" ? val : fallback);

    const nextValues = {
      platform_name: platformName,
      platform_tagline: tagline,
      support_email: supportEmail,
      default_language: defaultLanguage,
      timezone,
      maintenance_mode: boolField(b.maintenance_mode, current.maintenance_mode),
      allow_new_registrations: boolField(b.allow_new_registrations, current.allow_new_registrations),
      allow_room_creation: boolField(b.allow_room_creation, current.allow_room_creation),
      allow_public_rooms: boolField(b.allow_public_rooms, current.allow_public_rooms),
      max_upload_size_mb: maxUploadMb,
      allow_youtube: boolField(b.allow_youtube, current.allow_youtube),
      allow_direct_links: boolField(b.allow_direct_links, current.allow_direct_links),
      allow_file_uploads: boolField(b.allow_file_uploads, current.allow_file_uploads),
      enable_room_chat: boolField(b.enable_room_chat, current.enable_room_chat),
      enable_reactions: boolField(b.enable_reactions, current.enable_reactions),
    };

    try {
      const updated = await pool.query(
        `UPDATE public.platform_settings
         SET platform_name = $1,
             platform_tagline = $2,
             support_email = $3,
             default_language = $4,
             timezone = $5,
             maintenance_mode = $6,
             allow_new_registrations = $7,
             allow_room_creation = $8,
             allow_public_rooms = $9,
             max_upload_size_mb = $10,
             allow_youtube = $11,
             allow_direct_links = $12,
             allow_file_uploads = $13,
             enable_room_chat = $14,
             enable_reactions = $15,
             updated_at = clock_timestamp(),
             updated_by = $16::uuid
         WHERE id = 1
         RETURNING platform_name, platform_tagline, support_email, default_language, timezone,
                   maintenance_mode, allow_new_registrations, allow_room_creation, allow_public_rooms,
                   max_upload_size_mb, allow_youtube, allow_direct_links, allow_file_uploads,
                   enable_room_chat, enable_reactions,
                   require_reason_for_sensitive_actions, max_admin_concurrent_sessions, admin_ip_allowlist,
                   updated_at::text`,
        [
          nextValues.platform_name,
          nextValues.platform_tagline,
          nextValues.support_email,
          nextValues.default_language,
          nextValues.timezone,
          nextValues.maintenance_mode,
          nextValues.allow_new_registrations,
          nextValues.allow_room_creation,
          nextValues.allow_public_rooms,
          nextValues.max_upload_size_mb,
          nextValues.allow_youtube,
          nextValues.allow_direct_links,
          nextValues.allow_file_uploads,
          nextValues.enable_room_chat,
          nextValues.enable_reactions,
          req.admin!.userId,
        ],
      );
      if (updated.rows[0]) setPlatformSettingsCache(updated.rows[0]);
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "platform_settings.updated",
        targetType: "platform_settings",
        targetId: "1",
        beforeState: current as unknown as Record<string, unknown>,
        afterState: nextValues,
        req,
      });
      emitAdminTopics(["settings", "access", "system", "overview"], "platform_settings.updated");
      res.json({ success: true, config: updated.rows[0] ?? nextValues });
    } catch (err) {
      console.error("[Admin] Settings save error:", err);
      res.status(500).json({ error: "Failed to save settings" });
    }
  });

  router.post("/api/admin/settings/reset", requirePerm("access:manage"), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    try {
      const d = DEFAULT_PLATFORM_SETTINGS;
      const updated = await pool.query(
        `UPDATE public.platform_settings
         SET platform_name = $1,
             platform_tagline = $2,
             support_email = $3,
             default_language = $4,
             timezone = $5,
             maintenance_mode = $6,
             allow_new_registrations = $7,
             allow_room_creation = $8,
             allow_public_rooms = $9,
             max_upload_size_mb = $10,
             allow_youtube = $11,
             allow_direct_links = $12,
             allow_file_uploads = $13,
             enable_room_chat = $14,
             enable_reactions = $15,
             updated_at = clock_timestamp(),
             updated_by = $16::uuid
         WHERE id = 1
         RETURNING platform_name, platform_tagline, support_email, default_language, timezone,
                   maintenance_mode, allow_new_registrations, allow_room_creation, allow_public_rooms,
                   max_upload_size_mb, allow_youtube, allow_direct_links, allow_file_uploads,
                   enable_room_chat, enable_reactions,
                   require_reason_for_sensitive_actions, max_admin_concurrent_sessions, admin_ip_allowlist,
                   updated_at::text`,
        [
          d.platform_name, d.platform_tagline, d.support_email, d.default_language, d.timezone,
          d.maintenance_mode, d.allow_new_registrations, d.allow_room_creation, d.allow_public_rooms,
          d.max_upload_size_mb, d.allow_youtube, d.allow_direct_links, d.allow_file_uploads,
          d.enable_room_chat, d.enable_reactions, req.admin!.userId,
        ],
      );
      if (updated.rows[0]) setPlatformSettingsCache(updated.rows[0]);
      await recordAdminAuditLog(pool, {
        actor: req.admin!,
        action: "platform_settings.reset",
        targetType: "platform_settings",
        targetId: "1",
        req,
      });
      emitAdminTopics(["settings", "access", "system", "overview"], "platform_settings.reset");
      res.json({ success: true, config: updated.rows[0] });
    } catch (err) {
      console.error("[Admin] Settings reset error:", err);
      res.status(500).json({ error: "Failed to reset settings" });
    }
  });

  router.delete("/api/admin/account/sessions/:sessionId", requirePerm(), async (req: AuthedRequest, res: Response) => {
    const pool = requireDb(res);
    if (!pool) return;
    if (!getAuthSql().isCustom) {
      res.status(409).json({ error: "Session revocation is not available in this mode" });
      return;
    }
    const { sessionId } = req.params;
    if (!UUID_RE.test(sessionId)) {
      res.status(400).json({ error: "Invalid session ID" });
      return;
    }
    try {
      const revoked = await pool.query(
        `UPDATE app_auth.user_sessions
         SET revoked_at = clock_timestamp(), revoked_reason = 'user_revoked'
         WHERE id = $1::uuid AND user_id = $2::uuid AND audience = 'admin' AND revoked_at IS NULL
         RETURNING id`,
        [sessionId, req.admin!.userId],
      );
      if (revoked.rows.length === 0) {
        res.status(404).json({ error: "Session not found" });
        return;
      }
      res.json({ success: true });
    } catch (err) {
      console.error("[Admin] Self session revoke error:", err);
      res.status(500).json({ error: "Failed to revoke session" });
    }
  });

  return router;
}
