import type { Pool } from "pg";
import { getOrFetch, invalidateCacheKey, l1Cache, onCacheInvalidation, redisEdge } from "./redis.ts";

export interface PlatformSettings {
  platform_name: string;
  platform_tagline: string;
  support_email: string;
  default_language: "en" | "hi" | "es" | "fr" | "de";
  timezone: string;
  maintenance_mode: boolean;
  allow_new_registrations: boolean;
  allow_room_creation: boolean;
  allow_public_rooms: boolean;
  max_upload_size_mb: number;
  allow_youtube: boolean;
  allow_direct_links: boolean;
  allow_file_uploads: boolean;
  enable_room_chat: boolean;
  enable_reactions: boolean;
  require_reason_for_sensitive_actions: boolean;
  max_admin_concurrent_sessions: number;
  admin_ip_allowlist: string[];
  updated_at: string | null;
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  platform_name: "CoWatch",
  platform_tagline: "Watch Together, Anywhere",
  support_email: "support@cowatch.grkone.in",
  default_language: "en",
  timezone: "Asia/Kolkata",
  maintenance_mode: false,
  allow_new_registrations: true,
  allow_room_creation: true,
  allow_public_rooms: true,
  max_upload_size_mb: 50,
  allow_youtube: true,
  allow_direct_links: true,
  allow_file_uploads: true,
  enable_room_chat: true,
  enable_reactions: true,
  require_reason_for_sensitive_actions: true,
  max_admin_concurrent_sessions: 5,
  admin_ip_allowlist: [],
  updated_at: null,
};

let cached: { value: PlatformSettings; expiresAt: number } | null = null;
const SETTINGS_CACHE_KEY = "platform_settings:v1";
const CACHE_TTL_MS = 15_000;
const EDGE_TTL_SEC = 300;

onCacheInvalidation((key) => {
  if (key === SETTINGS_CACHE_KEY) {
    cached = null;
  }
});

export function invalidatePlatformSettingsCache(): void {
  cached = null;
  void invalidateCacheKey(SETTINGS_CACHE_KEY).catch(() => {});
}

export function setPlatformSettingsCache(next: PlatformSettings): void {
  cached = { value: next, expiresAt: Date.now() + CACHE_TTL_MS };
  l1Cache.set(SETTINGS_CACHE_KEY, next, CACHE_TTL_MS);
  if (redisEdge.isAvailable()) {
    void redisEdge.set(SETTINGS_CACHE_KEY, next, EDGE_TTL_SEC).catch(() => {});
  }
}

/** Synchronous reader for hot paths (e.g., Socket.IO handlers). Returns cached settings or defaults. */
export function getCachedPlatformSettings(): PlatformSettings {
  return cached?.value ?? DEFAULT_PLATFORM_SETTINGS;
}

function parseIpv4Int(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

/** Checks whether clientIp matches an entry in allowlist (exact IPv4/IPv6 or IPv4 CIDR). Empty list allows all. */
export function isIpAllowedByList(clientIp: string | null | undefined, allowlist: readonly string[]): boolean {
  if (!allowlist || allowlist.length === 0) return true;
  if (!clientIp) return false;
  const cleanClient = clientIp.replace(/^::ffff:/i, "").trim().toLowerCase();
  const clientV4 = parseIpv4Int(cleanClient);
  for (const rawEntry of allowlist) {
    const entry = rawEntry.replace(/^::ffff:/i, "").trim().toLowerCase();
    if (!entry) continue;
    if (entry === cleanClient) return true;
    const slash = entry.indexOf("/");
    if (slash > 0 && clientV4 !== null) {
      const baseStr = entry.slice(0, slash);
      const prefix = Number(entry.slice(slash + 1));
      const baseV4 = parseIpv4Int(baseStr);
      if (baseV4 !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
        if ((clientV4 & mask) === (baseV4 & mask)) return true;
      }
    }
  }
  return false;
}

export async function getPlatformSettings(pool: Pick<Pool, "query"> | null | undefined): Promise<PlatformSettings> {
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }
  if (!pool) {
    return DEFAULT_PLATFORM_SETTINGS;
  }
  try {
    const normalized = await getOrFetch<PlatformSettings>(
      SETTINGS_CACHE_KEY,
      async () => {
        const res = await pool.query<PlatformSettings>(
          `SELECT platform_name, platform_tagline, support_email, default_language, timezone,
                  maintenance_mode, allow_new_registrations, allow_room_creation, allow_public_rooms,
                  max_upload_size_mb, allow_youtube, allow_direct_links, allow_file_uploads,
                  enable_room_chat, enable_reactions,
                  require_reason_for_sensitive_actions, max_admin_concurrent_sessions, admin_ip_allowlist,
                  updated_at::text
           FROM public.platform_settings
           WHERE id = 1
           LIMIT 1`,
        );
        const row = res.rows[0];
        if (!row) {
          return DEFAULT_PLATFORM_SETTINGS;
        }
        return {
          ...DEFAULT_PLATFORM_SETTINGS,
          ...row,
          admin_ip_allowlist: Array.isArray(row.admin_ip_allowlist) ? row.admin_ip_allowlist : [],
        };
      },
      { l1TtlMs: CACHE_TTL_MS, l2TtlSec: EDGE_TTL_SEC, feature: "settings" },
    );
    cached = { value: normalized, expiresAt: Date.now() + CACHE_TTL_MS };
    return normalized;
  } catch {
    return DEFAULT_PLATFORM_SETTINGS;
  }
}

export const ALLOWED_LANGUAGES = new Set(["en", "hi", "es", "fr", "de"]);
export const IP_OR_CIDR_RE = /^([0-9]{1,3}\.){3}[0-9]{1,3}(\/([0-9]|[12][0-9]|3[0-2]))?$|^[0-9a-f:]{2,45}$/i;
