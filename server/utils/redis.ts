import config from "../config.ts";
import { Redis } from "ioredis";
import { getStartOfHour } from "./time.ts";
import { RedisMetrics } from "./redisMetrics.ts";

export { RedisMetrics };

// =====================================================================
// CoWatch Redis Architecture
//
// 1. PostgreSQL    — Authoritative durable state (auth, quota, room lifecycle)
// 2. Redis Core    — Distributed coordination (leases, locks, idempotency, pub/sub, rate limits)
// 3. Redis Edge    — Disposable cache & presence (metadata, room counts, batched presence)
// 4. Redis Metrics  — Analytics (counters, HyperLogLog distincts, buffered periodic flushes)
// 5. Redis Security — Rate limiting & abuse protection (REDIS_URL, isolated from Core leases)
// 6. Local L1       — Process-local cache (bounded in-memory LRU + TTL)
//
// Topology Invariants:
// - PostgreSQL: Sole durable source of truth.
// - Redis Core: Distributed coordination only. NEVER store room/playback/auth truth here.
//   Failure mode: Fail closed for coordination operations.
// - Redis Edge: Disposable cache & presence. Safe to drop at any time. NEVER makes auth decisions.
//   Failure mode: Transparently fall back to PostgreSQL and L1 cache.
// - Redis Metrics: Analytics telemetry only. Buffers in RAM and flushes in batches.
//   Failure mode: Drops or buffers gracefully without interrupting application operations.
// - Local L1: Bounded RAM cache. NEVER authoritative.
// =====================================================================

// Bounded in-memory L1 Cache
interface L1Entry<T> {
  value: T;
  expiresAt: number;
}

export class BoundedL1Cache {
  private cache = new Map<string, L1Entry<unknown>>();
  private maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  public get<T>(key: string): T | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return undefined;
    }
    // Re-insert to maintain LRU access order
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value as T;
  }

  public set<T>(key: string, value: T, ttlMs: number): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      // Evict oldest item (first key in Map iterator)
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  public invalidate(key: string): boolean {
    return this.cache.delete(key);
  }

  public clear(): void {
    this.cache.clear();
  }

  public size(): number {
    return this.cache.size;
  }
}

export const l1Cache = new BoundedL1Cache(1000);

function sanitizeRedisError(message: string): string {
  return String(message || "Unknown Redis error").replace(
    /(rediss?:)?\/\/[^\s@]+@/gi,
    "$1//[REDACTED]@",
  );
}

// Helper to create managed, resilient Redis connections
function createRedisClient(url: string | undefined, name: string): Redis | undefined {
  if (!url) return undefined;
  const normalizedUrl = url.trim().replace(/^["']+|["']+$/g, "");
  if (!normalizedUrl) return undefined;
  try {
    const isTls = normalizedUrl.startsWith("rediss://");
    const client = new Redis(normalizedUrl, {
      maxRetriesPerRequest: 2,
      retryStrategy: (times) => {
        return Math.min(times * 200, 3000);
      },
      reconnectOnError: (err) => {
        const targetErrors = ["READONLY", "ECONNRESET", "ETIMEDOUT", "EPIPE"];
        if (targetErrors.some((code) => err.message.includes(code))) {
          return true;
        }
        return false;
      },
      keepAlive: 10000,
      enableReadyCheck: true,
      lazyConnect: false,
      ...(isTls ? { tls: {} } : {}),
    });
    client.on("error", (err) => {
      console.warn(`[REDIS ${name.toUpperCase()} ERROR]:`, sanitizeRedisError(err.message));
    });
    client.on("connect", () => {
      console.log(`[REDIS ${name.toUpperCase()}]: Connected`);
    });
    client.on("ready", () => {
      console.log(`[REDIS ${name.toUpperCase()}]: Ready`);
    });
    return client;
  } catch (err: any) {
    console.warn(`[REDIS ${name.toUpperCase()} INIT FAILED]:`, sanitizeRedisError(err.message));
    return undefined;
  }
}

export type RedisTier = "core" | "edge" | "metrics" | "security";

export class ManagedRedisClient {
  public readonly tier: RedisTier;
  public readonly client: Redis | undefined;

  constructor(tier: RedisTier, url: string | undefined) {
    this.tier = tier;
    this.client = createRedisClient(url, tier);
  }

  public isReady(): boolean {
    return Boolean(this.client && this.client.status === "ready");
  }

  public getStatus(): string {
    return this.client ? this.client.status : "unconfigured";
  }

  public async execute<T>(
    feature: string,
    op: string,
    action: (c: Redis) => Promise<T>
  ): Promise<T | undefined> {
    if (!this.client) {
      if (this.tier === "core") {
        throw new Error(`[REDIS CORE ERROR] Client unavailable for ${feature}:${op}`);
      }
      return undefined;
    }
    if (this.tier !== "core" && this.client.status !== "ready") {
      return undefined;
    }
    const start = Date.now();
    try {
      const res = await action(this.client);
      RedisMetrics.recordCommand(feature, op, Date.now() - start, true, this.tier);
      return res;
    } catch (err: any) {
      RedisMetrics.recordCommand(feature, op, Date.now() - start, false, this.tier);
      console.warn(`[REDIS ${this.tier.toUpperCase()} ${op.toUpperCase()} ERROR] (${feature}):`, err.message);
      if (this.tier === "core") {
        throw err;
      }
      return undefined;
    }
  }
}

// Redis Topology (supports 2-instance consolidated or 3/4-instance dedicated deployments)
// Production requires REDIS_CORE_URL and REDIS_EDGE_URL:
//   - Instance A (Core + Security): REDIS_CORE_URL (optional separate REDIS_URL for dedicated rate limits)
//   - Instance B (Edge + Metrics):  REDIS_EDGE_URL (optional separate REDIS_METRICS_URL for dedicated analytics)
// When tiers share a URL (or optional URLs are omitted), the exact same ManagedRedisClient
// and TCP connection are reused to avoid duplicate connections and ready-check overhead.
function normalizeRedisUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim().replace(/^["']+|["']+$/g, "");
  return trimmed || undefined;
}

let coreUrl: string | undefined;
let edgeUrl: string | undefined;
let metricsUrl: string | undefined;
let securityUrl: string | undefined;

if (config.NODE_ENV === "production") {
  coreUrl = normalizeRedisUrl(config.REDIS_CORE_URL);
  edgeUrl = normalizeRedisUrl(config.REDIS_EDGE_URL);

  const missing = [
    ["REDIS_CORE_URL", coreUrl],
    ["REDIS_EDGE_URL", edgeUrl],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new Error(
      `[REDIS TOPOLOGY FATAL] Production requires Redis URLs: ${missing.join(", ")}`
    );
  }

  const rawMetrics = normalizeRedisUrl(config.REDIS_METRICS_URL);
  metricsUrl = rawMetrics || edgeUrl;

  const rawSecurity = normalizeRedisUrl(config.REDIS_URL);
  securityUrl =
    rawSecurity && rawSecurity !== coreUrl && rawSecurity !== edgeUrl && rawSecurity !== metricsUrl
      ? rawSecurity
      : undefined;
} else {
  // Local development / testing compatibility fallback
  const fallback = normalizeRedisUrl(config.REDIS_URL);
  coreUrl = normalizeRedisUrl(config.REDIS_CORE_URL) || fallback;
  edgeUrl = normalizeRedisUrl(config.REDIS_EDGE_URL) || fallback;
  metricsUrl = normalizeRedisUrl(config.REDIS_METRICS_URL) || edgeUrl;
  securityUrl =
    fallback &&
    fallback !== coreUrl &&
    fallback !== edgeUrl &&
    fallback !== metricsUrl
      ? fallback
      : undefined;
}

export const coreRedis = new ManagedRedisClient("core", coreUrl);
export const edgeRedis = new ManagedRedisClient("edge", edgeUrl);
export const metricsRedis: ManagedRedisClient =
  metricsUrl && metricsUrl === edgeUrl
    ? edgeRedis
    : new ManagedRedisClient("metrics", metricsUrl);
export const securityRedis: ManagedRedisClient =
  securityUrl && securityUrl === coreUrl
    ? coreRedis
    : new ManagedRedisClient("security", securityUrl);

function getRateLimitClient(): ManagedRedisClient {
  return securityRedis.client ? securityRedis : coreRedis;
}

export const redisSecurity = {
  isConfigured(): boolean {
    return Boolean(getRateLimitClient().client);
  },
  isAvailable(): boolean {
    return getRateLimitClient().isReady();
  },
  getStatus(): string {
    return getRateLimitClient().getStatus();
  },
};

export async function waitForRedisReady(timeoutMs = 5000): Promise<boolean> {
  const clients = Array.from(
    new Set([coreRedis.client, edgeRedis.client, metricsRedis.client, securityRedis.client].filter(Boolean) as Redis[]),
  );
  if (clients.length === 0) return false;
  const readyPromises = clients.map((c) => {
    if (c.status === "ready") return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(c.status === "ready"), timeoutMs);
      c.once("ready", () => {
        clearTimeout(timer);
        resolve(true);
      });
      c.once("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
  });
  const results = await Promise.all(readyPromises);
  return results.every(Boolean);
}

// =====================================================================
// Redis Core: Distributed Coordination (Leases, Invalidation, Rate Limits)
// Strict Invariant: NEVER store playback state, auth decisions, or durable truth here.
// =====================================================================
export type RedisAvailability =
  | {
      available: true;
    }
  | {
      available: false;
      reason: "NOT_CONFIGURED" | "NOT_READY";
    };

const RELEASE_LEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

export const redisCore = {
  getAvailability(): RedisAvailability {
    if (!coreRedis.client) {
      return {
        available: false,
        reason: "NOT_CONFIGURED",
      };
    }

    if (coreRedis.client.status !== "ready") {
      return {
        available: false,
        reason: "NOT_READY",
      };
    }

    return {
      available: true,
    };
  },

  isAvailable(): boolean {
    return this.getAvailability().available;
  },

  async setLease(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const res = await coreRedis.execute("lease", "set", (c) =>
      c.set(`core:lease:${key}`, value, "EX", ttlSeconds, "NX")
    );
    return res === "OK";
  },

  async getLease(key: string): Promise<string | null> {
    const res = await coreRedis.execute("lease", "get", (c) =>
      c.get(`core:lease:${key}`)
    );
    return res ?? null;
  },

  async delLease(key: string, value: string): Promise<boolean> {
    const res = await coreRedis.execute("lease", "del", (c) =>
      c.eval(
        RELEASE_LEASE_SCRIPT,
        1,
        `core:lease:${key}`,
        value,
      ) as Promise<number>
    );
    return res === 1;
  },

  async publishInvalidation(channel: string, payload: string): Promise<number> {
    const res = await coreRedis.execute("invalidation", "publish", (c) =>
      c.publish(`core:inv:${channel}`, payload)
    );
    return res || 0;
  },
};

// =====================================================================
// Redis Edge: High-Volume Disposable Cache & Batched Presence
// Strict Invariant: Safe to lose at any time. NEVER makes auth decisions.
// =====================================================================
export const redisEdge = {
  isAvailable(): boolean {
    return edgeRedis.isReady();
  },

  async get<T = string>(key: string): Promise<T | null> {
    const res = await edgeRedis.execute("cache", "get", (c) =>
      c.get(`edge:cache:${key}`)
    );
    if (!res) return null;
    try {
      return JSON.parse(res) as T;
    } catch {
      return res as unknown as T;
    }
  },

  async set<T = unknown>(key: string, value: T, ttlSeconds: number): Promise<boolean> {
    if (RedisMetrics.isDegradedMode()) {
      return false;
    }
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    const res = await edgeRedis.execute("cache", "set", (c) =>
      c.set(`edge:cache:${key}`, serialized, "EX", ttlSeconds)
    );
    return res === "OK";
  },

  async del(key: string): Promise<boolean> {
    const res = await edgeRedis.execute("cache", "del", (c) =>
      c.del(`edge:cache:${key}`)
    );
    return Boolean(res && res > 0);
  },

  async getBuffer(key: string): Promise<Buffer | null> {
    const res = await edgeRedis.execute("cache", "get", (c) =>
      c.getBuffer(`edge:cache:${key}`)
    );
    return res ?? null;
  },

  async setBuffer(key: string, buf: Buffer, ttlSeconds: number): Promise<boolean> {
    if (RedisMetrics.isDegradedMode()) {
      return false;
    }
    const res = await edgeRedis.execute("cache", "set", (c) =>
      c.set(`edge:cache:${key}`, buf, "EX", ttlSeconds)
    );
    return res === "OK";
  },

  // Presence batch operations (single Hash structure in Edge tier)
  async updateRoomPresenceBatch(updates: Record<string, string>): Promise<void> {
    if (Object.keys(updates).length === 0) return;
    await edgeRedis.execute("presence", "hset", (c) =>
      c.hset("edge:presence:rooms", updates)
    );
  },

  async removeRoomPresenceBatch(roomIds: string[]): Promise<void> {
    if (roomIds.length === 0) return;
    await edgeRedis.execute("presence", "hdel", (c) =>
      c.hdel("edge:presence:rooms", ...roomIds)
    );
  },

  async getRoomPresenceBatch(): Promise<Record<string, string>> {
    const res = await edgeRedis.execute("presence", "hgetall", (c) =>
      c.hgetall("edge:presence:rooms")
    );
    return res || {};
  },
};

// =====================================================================
// Redis Metrics: Analytics Buffer & Periodic Flushing
// Strict Invariant: Buffers in process RAM and flushes in batches. Never blocks app ops.
// =====================================================================
class MetricsBatchBuffer {
  private countBuffer = new Map<string, number>();
  private distinctBuffer = new Map<string, Set<string>>();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.flushTimer = setInterval(() => {
      this.flush().catch((e) => console.warn("[METRICS FLUSH FAILED]:", e.message));
    }, 10000); // 10s periodic batch flush
    if (this.flushTimer.unref) this.flushTimer.unref();
  }

  public recordCount(prefix: string, amount = 1): void {
    const key = `${prefix}:${getStartOfHour()}`;
    const current = this.countBuffer.get(key) || 0;
    this.countBuffer.set(key, current + amount);
  }

  public recordDistinct(prefix: string, item: string): void {
    const key = `${prefix}:${getStartOfHour()}`;
    let set = this.distinctBuffer.get(key);
    if (!set) {
      set = new Set();
      this.distinctBuffer.set(key, set);
    }
    set.add(item);
  }

  public async flush(): Promise<void> {
    if (!metricsRedis.client || metricsRedis.client.status !== "ready" || (this.countBuffer.size === 0 && this.distinctBuffer.size === 0)) {
      return;
    }
    const counts = Array.from(this.countBuffer.entries());
    const distincts = Array.from(this.distinctBuffer.entries());
    this.countBuffer.clear();
    this.distinctBuffer.clear();

    await metricsRedis.execute("analytics", "pipeline", async (client) => {
      const pipe = client.pipeline();
      for (const [key, val] of counts) {
        pipe.incrby(key, val);
        pipe.expire(key, 86400);
      }
      for (const [key, items] of distincts) {
        pipe.pfadd(key, ...Array.from(items));
        pipe.expire(key, 86400);
      }
      await pipe.exec();
    });
  }
}

export const metricsBuffer = new MetricsBatchBuffer();

// redisMetrics service wrapper
export const redisMetricsClient = {
  isAvailable(): boolean {
    return metricsRedis.isReady();
  },

  async flush(): Promise<void> {
    await metricsBuffer.flush();
  },

  async getCountDay(prefix: string): Promise<number> {
    if (!metricsRedis.client) return 0;
    const keyArr: string[] = [];
    for (let i = 0; i < 24; i += 1) {
      keyArr.push(`${prefix}:${getStartOfHour() - i * 3600 * 1000}`);
    }
    const values = await metricsRedis.execute("analytics", "mget", (c) =>
      c.mget(...keyArr)
    );
    return (values || []).reduce((a: number, b: any) => (Number(a) || 0) + (Number(b) || 0), 0);
  },

  async getCountHour(prefix: string): Promise<number> {
    if (!metricsRedis.client) return 0;
    const value = await metricsRedis.execute("analytics", "get", (c) =>
      c.get(`${prefix}:${getStartOfHour() - 3600 * 1000}`)
    );
    return Number(value) || 0;
  },

  async getCountDayDistinct(prefix: string): Promise<number> {
    if (!metricsRedis.client) return 0;
    const keyArr: string[] = [];
    for (let i = 0; i < 24; i += 1) {
      keyArr.push(`${prefix}:${getStartOfHour() - i * 3600 * 1000}`);
    }
    const res = await metricsRedis.execute("analytics", "pfcount", (c) =>
      c.pfcount(...keyArr)
    );
    return res || 0;
  },

  async getCountHourDistinct(prefix: string): Promise<number> {
    if (!metricsRedis.client) return 0;
    const res = await metricsRedis.execute("analytics", "pfcount", (c) =>
      c.pfcount(`${prefix}:${getStartOfHour() - 3600 * 1000}`)
    );
    return res || 0;
  },
};

// Backward-compatible export functions for metrics
export async function redisCount(prefix: string) {
  metricsBuffer.recordCount(prefix, 1);
}

export async function redisCountDistinct(prefix: string, item: string) {
  metricsBuffer.recordDistinct(prefix, item);
}

export async function getRedisCountDay(prefix: string) {
  return redisMetricsClient.getCountDay(prefix);
}

export async function getRedisCountHour(prefix: string) {
  return redisMetricsClient.getCountHour(prefix);
}

export async function getRedisCountDayDistinct(prefix: string) {
  return redisMetricsClient.getCountDayDistinct(prefix);
}

export async function getRedisCountHourDistinct(prefix: string) {
  return redisMetricsClient.getCountHourDistinct(prefix);
}

// =====================================================================
// Request Flow: Local L1 (RAM) -> Redis Edge (Cache) -> PostgreSQL (Authoritative Truth)
// =====================================================================
export async function getOrFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: {
    l1TtlMs?: number;    // default 5 seconds
    l2TtlSec?: number;   // default 60 seconds
    feature?: string;   // feature tag for metrics
  } = {}
): Promise<T> {
  const { l1TtlMs = 5000, l2TtlSec = 60, feature = "cache" } = options;

  // 1. Check L1 Memory Cache (0 Redis commands, 0 DB queries)
  const l1Hit = l1Cache.get<T>(key);
  if (l1Hit !== undefined) {
    RedisMetrics.recordCacheHit(feature);
    return l1Hit;
  }
  RedisMetrics.recordCacheMiss(feature);

  // 2. Check L2 Redis Edge Cache (1 Redis command, 0 DB queries)
  if (redisEdge.isAvailable() && !RedisMetrics.isDegradedMode()) {
    try {
      const l2Hit = await redisEdge.get<T>(key);
      if (l2Hit !== null && l2Hit !== undefined) {
        l1Cache.set(key, l2Hit, l1TtlMs);
        RedisMetrics.recordCacheHit(feature);
        return l2Hit;
      }
    } catch (err: any) {
      // Failure Matrix: Cache fails -> transparently fall through to DB
      console.warn(`[CACHE DEGRADE] Falling back to DB for key ${key}:`, err.message);
    }
  }

  // 3. Query PostgreSQL (Authority)
  // Failure Matrix: DB fails -> REJECT (never fall back to Redis for durable truth)
  const dbData = await fetcher();

  // Populate L1 & L2 on successful fetch
  l1Cache.set(key, dbData, l1TtlMs);
  if (redisEdge.isAvailable() && !RedisMetrics.isDegradedMode()) {
    redisEdge.set(key, dbData, l2TtlSec).catch(() => {});
  }

  return dbData;
}

// Invalidation Orchestration: DB Commit -> Core Publish -> L1 Invalidate
type InvalidationListener = (key: string) => void;
const invalidationListeners = new Set<InvalidationListener>();
let invalidationSubClient: Redis | null = null;

export function onCacheInvalidation(listener: InvalidationListener): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

export async function startCacheInvalidationSubscriber(): Promise<boolean> {
  if (!coreRedis.client || invalidationSubClient) return false;
  try {
    const sub = coreRedis.client.duplicate({
      lazyConnect: false,
      maxRetriesPerRequest: 2,
    });
    sub.on("error", (err) => {
      console.warn("[REDIS CORE SUB ERROR]:", err.message);
    });
    sub.on("message", (channel: string, key: string) => {
      if (channel !== "core:inv:cache_invalidation" || !key) return;
      l1Cache.invalidate(key);
      for (const listener of invalidationListeners) {
        try {
          listener(key);
        } catch {
          // ignore listener error
        }
      }
    });
    await sub.subscribe("core:inv:cache_invalidation");
    invalidationSubClient = sub;
    console.log("[REDIS CORE]: Cross-instance cache invalidation subscriber active");
    return true;
  } catch (err: any) {
    console.warn("[REDIS CORE SUB INIT FAILED]:", err.message);
    return false;
  }
}

export async function stopCacheInvalidationSubscriber(): Promise<void> {
  if (!invalidationSubClient) return;
  const sub = invalidationSubClient;
  invalidationSubClient = null;
  try {
    await sub.unsubscribe("core:inv:cache_invalidation").catch(() => {});
    sub.disconnect();
  } catch {
    // ignore shutdown error
  }
}

export async function invalidateCacheKey(key: string): Promise<void> {
  // 1. Invalidate local L1
  l1Cache.invalidate(key);
  for (const listener of invalidationListeners) {
    try {
      listener(key);
    } catch {
      // ignore
    }
  }
  // 2. Invalidate L2 Edge
  if (redisEdge.isAvailable()) {
    await redisEdge.del(key);
  }
  // 3. Publish invalidation for other instances via Redis Core
  if (redisCore.isAvailable()) {
    await redisCore.publishInvalidation("cache_invalidation", key);
  }
}

/**
 * Invalidates multiple cache keys (e.g. room UUID + joiningId aliases) in parallel.
 */
export async function invalidateCacheKeys(keys: readonly (string | null | undefined)[]): Promise<void> {
  const unique = Array.from(new Set(keys.filter((k): k is string => Boolean(k))));
  if (unique.length === 0) return;
  await Promise.all(unique.map((k) => invalidateCacheKey(k).catch(() => {})));
}

/**
 * Write-through cache helper: call ONLY after PostgreSQL commit succeeds.
 * Updates L1 RAM and Redis Edge immediately, then notifies sibling instances to drop stale L1.
 */
export async function setCacheKey<T>(
  key: string,
  value: T,
  options: { l1TtlMs?: number; l2TtlSec?: number; broadcast?: boolean } = {},
): Promise<void> {
  const { l1TtlMs = 5_000, l2TtlSec = 60, broadcast = false } = options;
  l1Cache.set(key, value, l1TtlMs);
  if (redisEdge.isAvailable() && !RedisMetrics.isDegradedMode()) {
    await redisEdge.set(key, value, l2TtlSec).catch(() => {});
  }
  if (broadcast && redisCore.isAvailable()) {
    await redisCore.publishInvalidation("cache_invalidation", key).catch(() => {});
  }
}

// Atomic rate-limiting ops executed on dedicated SECURITY Redis (REDIS_URL),
// falling back to CORE only if a 4th dedicated instance is not configured.
const ATOMIC_INCR_EXPIRE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current
`;

export async function atomicIncrWithTtl(key: string, ttlSeconds: number, feature = "ratelimit"): Promise<number> {
  const target = getRateLimitClient();
  const res = await target.execute(feature, "eval", (c) =>
    c.eval(ATOMIC_INCR_EXPIRE_LUA, 1, key, ttlSeconds)
  );
  if (res === undefined) {
    throw new Error(`[REDIS ${target.tier.toUpperCase()}] Unavailable for ${feature}:eval`);
  }
  return Number(res);
}

export async function getRateLimitCount(key: string, feature = "ratelimit"): Promise<number> {
  const target = getRateLimitClient();
  const res = await target.execute(feature, "get", (c) =>
    c.get(key)
  );
  return Number(res) || 0;
}

export async function getRateLimitTtl(key: string, feature = "ratelimit"): Promise<number> {
  const target = getRateLimitClient();
  const res = await target.execute(feature, "ttl", (c) =>
    c.ttl(key)
  );
  return Number(res) || -1;
}

export async function delRateLimit(key: string, feature = "ratelimit"): Promise<boolean> {
  const target = getRateLimitClient();
  const res = await target.execute(feature, "del", (c) =>
    c.del(key)
  );
  return Boolean(res && res > 0);
}
