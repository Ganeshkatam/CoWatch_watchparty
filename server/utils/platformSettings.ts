import type { Pool } from "pg";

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
const CACHE_TTL_MS = 15_000;

export function invalidatePlatformSettingsCache(): void {
  cached = null;
}

export function setPlatformSettingsCache(next: PlatformSettings): void {
  cached = { value: next, expiresAt: Date.now() + CACHE_TTL_MS };
}

export async function getPlatformSettings(pool: Pick<Pool, "query"> | null | undefined): Promise<PlatformSettings> {
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }
  if (!pool) {
    return DEFAULT_PLATFORM_SETTINGS;
  }
  try {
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
    const normalized: PlatformSettings = {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...row,
      admin_ip_allowlist: Array.isArray(row.admin_ip_allowlist) ? row.admin_ip_allowlist : [],
    };
    setPlatformSettingsCache(normalized);
    return normalized;
  } catch {
    return DEFAULT_PLATFORM_SETTINGS;
  }
}

export const ALLOWED_LANGUAGES = new Set(["en", "hi", "es", "fr", "de"]);
export const IP_OR_CIDR_RE = /^([0-9]{1,3}\.){3}[0-9]{1,3}(\/([0-9]|[12][0-9]|3[0-2]))?$|^[0-9a-f:]{2,45}$/i;
