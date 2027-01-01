import type { Pool } from "pg";
import config from "../config.ts";
import {
  redisSecurity,
  redisCount,
  atomicIncrWithTtl,
  getRateLimitCount,
  getRateLimitTtl,
  delRateLimit,
} from "./redis.ts";
import { postgres as defaultPostgres } from "./postgres.ts";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
  backendUnavailable?: boolean;
}

// In-memory sliding window fallback store (key -> array of timestamps in ms)
const inMemoryStore = new Map<string, number[]>();

// Run sweep timer to prevent memory leaks in standalone mode
let cleanupTimer: NodeJS.Timeout | null = null;

function ensureCleanupTimer() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of inMemoryStore.entries()) {
      // Keep entries up to 1 hour
      const valid = timestamps.filter((t) => now - t < 3600 * 1000);
      if (valid.length === 0) {
        inMemoryStore.delete(key);
      } else {
        inMemoryStore.set(key, valid);
      }
    }
  }, 60 * 1000);
  if (cleanupTimer.unref) {
    cleanupTimer.unref();
  }
}

export async function checkRateLimit(
  key: string,
  maxAttempts: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;

  if (redisSecurity.isAvailable()) {
    try {
      const redisKey = `ratelimit:${key}`;
      const currentCount = await getRateLimitCount(redisKey);

      if (currentCount >= maxAttempts) {
        const ttl = await getRateLimitTtl(redisKey);
        return {
          allowed: false,
          retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
          remainingAttempts: 0,
        };
      }

      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: Math.max(0, maxAttempts - currentCount),
      };
    } catch (err) {
      console.warn("Redis rate limit check error, falling back to memory:", err);
    }
  }

  ensureCleanupTimer();
  const timestamps = (inMemoryStore.get(key) || []).filter(
    (t) => now - t < windowMs,
  );
  inMemoryStore.set(key, timestamps);

  if (timestamps.length >= maxAttempts) {
    const oldest = timestamps[0];
    const elapsed = now - oldest;
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - elapsed) / 1000));
    return {
      allowed: false,
      retryAfterSeconds,
      remainingAttempts: 0,
    };
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingAttempts: maxAttempts - timestamps.length,
  };
}

export async function recordAttempt(
  key: string,
  windowSeconds: number,
): Promise<void> {
  const now = Date.now();

  if (redisSecurity.isAvailable()) {
    try {
      const redisKey = `ratelimit:${key}`;
      // Phase 3 Command Economics: Atomic INCR with TTL applied on creation only (no separate EXPIRE round-trip)
      await atomicIncrWithTtl(redisKey, windowSeconds, "ratelimit");
      return;
    } catch (err) {
      console.warn("Redis rate limit record error, falling back to memory:", err);
    }
  }

  ensureCleanupTimer();
  const timestamps = inMemoryStore.get(key) || [];
  timestamps.push(now);
  inMemoryStore.set(key, timestamps);
}

/**
 * Single round-trip atomic rate limit check + increment via Redis Core Lua script.
 * Falls back cleanly to sliding-window memory store when Core Redis is unavailable.
 */
export async function consumeRateLimitAtomic(
  key: string,
  maxAttempts: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  if (redisSecurity.isAvailable()) {
    try {
      const redisKey = `ratelimit:${key}`;
      const count = await atomicIncrWithTtl(redisKey, windowSeconds, "ratelimit");
      if (count > maxAttempts) {
        void redisCount("rateLimitBlocks");
        const ttl = await getRateLimitTtl(redisKey);
        return {
          allowed: false,
          retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
          remainingAttempts: 0,
        };
      }
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: Math.max(0, maxAttempts - count),
      };
    } catch (err) {
      console.warn("Redis atomic rate limit error, falling back to memory:", err);
    }
  }
  const result = await checkRateLimit(key, maxAttempts, windowSeconds);
  if (result.allowed) {
    await recordAttempt(key, windowSeconds);
  }
  return result;
}

export async function resetRateLimit(key: string): Promise<void> {
  if (redisSecurity.isAvailable()) {
    try {
      await delRateLimit(`ratelimit:${key}`);
    } catch (err) {
      console.warn("Redis rate limit reset error:", err);
    }
  }
  inMemoryStore.delete(key);
}

// Passcode-specific limits (5-minute sliding window)
export const PASSCODE_LIMITS = {
  PER_IP: { max: 15, windowSeconds: 300 },
  PER_ROOM: { max: 30, windowSeconds: 300 },
  PER_USER: { max: 10, windowSeconds: 300 },
};

export interface PasscodeRateLimitKeys {
  ip: string;
  roomId: string;
  userId?: string;
}

export async function checkPasscodeRateLimits(
  targets: PasscodeRateLimitKeys,
): Promise<RateLimitResult> {
  const cleanIp = (targets.ip || "unknown").trim();
  const cleanRoomId = (targets.roomId || "unknown").trim();

  // 1. Check IP limit
  const ipResult = await checkRateLimit(
    `passcode:ip:${cleanIp}`,
    PASSCODE_LIMITS.PER_IP.max,
    PASSCODE_LIMITS.PER_IP.windowSeconds,
  );
  if (!ipResult.allowed) {
    return ipResult;
  }

  // 2. Check Room limit
  const roomResult = await checkRateLimit(
    `passcode:room:${cleanRoomId}`,
    PASSCODE_LIMITS.PER_ROOM.max,
    PASSCODE_LIMITS.PER_ROOM.windowSeconds,
  );
  if (!roomResult.allowed) {
    return roomResult;
  }

  // 3. Check User limit if authenticated
  if (targets.userId) {
    const userResult = await checkRateLimit(
      `passcode:user:${targets.userId.trim()}`,
      PASSCODE_LIMITS.PER_USER.max,
      PASSCODE_LIMITS.PER_USER.windowSeconds,
    );
    if (!userResult.allowed) {
      return userResult;
    }
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remainingAttempts: Math.min(
      ipResult.remainingAttempts,
      roomResult.remainingAttempts,
    ),
  };
}

export async function recordPasscodeFailure(
  targets: PasscodeRateLimitKeys,
): Promise<void> {
  const cleanIp = (targets.ip || "unknown").trim();
  const cleanRoomId = (targets.roomId || "unknown").trim();

  await Promise.all([
    recordAttempt(`passcode:ip:${cleanIp}`, PASSCODE_LIMITS.PER_IP.windowSeconds),
    recordAttempt(`passcode:room:${cleanRoomId}`, PASSCODE_LIMITS.PER_ROOM.windowSeconds),
    targets.userId
      ? recordAttempt(`passcode:user:${targets.userId.trim()}`, PASSCODE_LIMITS.PER_USER.windowSeconds)
      : Promise.resolve(),
  ]);
}

export async function resetPasscodeLimits(
  targets: PasscodeRateLimitKeys,
): Promise<void> {
  const cleanIp = (targets.ip || "unknown").trim();
  const cleanRoomId = (targets.roomId || "unknown").trim();

  await Promise.all([
    resetRateLimit(`passcode:ip:${cleanIp}`),
    resetRateLimit(`passcode:room:${cleanRoomId}`),
    targets.userId
      ? resetRateLimit(`passcode:user:${targets.userId.trim()}`)
      : Promise.resolve(),
  ]);
}

/**
 * Extracts the client IP from Express's proxy-aware `req.ip` or the raw socket address.
 * Never parses untrusted `X-Forwarded-For` headers directly.
 */
export function getClientIp(req: {
  ip?: string;
  socket?: { remoteAddress?: string | undefined };
}): string {
  const candidate = req.ip || req.socket?.remoteAddress || "unknown";
  const trimmed = String(candidate).trim();
  return trimmed || "unknown";
}

export function clearInMemoryRateLimitsForTesting(): void {
  inMemoryStore.clear();
}

/**
 * Atomic, fail-closed authentication rate limiter.
 * - Primary: Redis atomic INCR+TTL (single round-trip, zero check-then-record race).
 * - Fallback: PostgreSQL `public.consume_durable_rate_limit` (FOR UPDATE token bucket).
 * - In production, NEVER silently falls back to in-memory storage; returns
 *   `{ allowed: false, backendUnavailable: true }` so callers respond HTTP 503.
 */
export async function consumeAuthRateLimit(
  key: string,
  maxAttempts: number,
  windowSeconds: number,
  options?: {
    db?: Pool | null;
    nodeEnv?: string;
    redisIncrFn?: (redisKey: string, ttlSeconds: number) => Promise<number>;
    redisAvailable?: boolean;
  },
): Promise<RateLimitResult> {
  const nodeEnv = options?.nodeEnv ?? config.NODE_ENV ?? "production";
  const db = options?.db !== undefined ? options.db : defaultPostgres;
  const redisKey = `ratelimit:auth:${key}`;
  const useRedis = options?.redisAvailable !== undefined ? options.redisAvailable : redisSecurity.isAvailable();

  if (useRedis) {
    try {
      const count = options?.redisIncrFn
        ? await options.redisIncrFn(redisKey, windowSeconds)
        : await atomicIncrWithTtl(redisKey, windowSeconds, "ratelimit");
      if (count > maxAttempts) {
        const ttl = options?.redisIncrFn ? windowSeconds : await getRateLimitTtl(redisKey);
        return {
          allowed: false,
          retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
          remainingAttempts: 0,
        };
      }
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: Math.max(0, maxAttempts - count),
      };
    } catch (err) {
      console.warn("[RateLimit] Redis atomic auth limit failed; trying PostgreSQL durable fallback:", err);
    }
  }

  if (db) {
    try {
      const res = await db.query<{
        allowed: boolean;
        remaining: number;
        retry_after_seconds: number;
      }>(
        `SELECT allowed, remaining, retry_after_seconds
         FROM public.consume_durable_rate_limit($1::text, $2::integer, $3::integer, 1)`,
        [`auth:${key}`, maxAttempts, windowSeconds],
      );
      const row = res.rows[0];
      if (row) {
        return {
          allowed: Boolean(row.allowed),
          remainingAttempts: Math.max(0, Number(row.remaining) || 0),
          retryAfterSeconds: Math.max(0, Number(row.retry_after_seconds) || 0),
        };
      }
    } catch (err) {
      console.error("[RateLimit] PostgreSQL durable auth limit failed:", err);
    }
  }

  if (nodeEnv === "production") {
    return {
      allowed: false,
      retryAfterSeconds: 30,
      remainingAttempts: 0,
      backendUnavailable: true,
    };
  }

  // Non-production local development convenience only
  const check = await checkRateLimit(`auth:${key}`, maxAttempts, windowSeconds);
  if (check.allowed) {
    await recordAttempt(`auth:${key}`, windowSeconds);
  }
  return check;
}
