-- Singleton platform configuration & access policy table.
-- Strict backend-only access: RLS enabled, no PUBLIC/anon/authenticated grants.

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  platform_name text NOT NULL DEFAULT 'CoWatch' CHECK (char_length(btrim(platform_name)) BETWEEN 1 AND 60),
  platform_tagline text NOT NULL DEFAULT 'Watch Together, Anywhere' CHECK (char_length(platform_tagline) <= 140),
  support_email text NOT NULL DEFAULT 'support@cowatch.grkone.in' CHECK (char_length(support_email) <= 160),
  default_language text NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'hi', 'es', 'fr', 'de')),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  maintenance_mode boolean NOT NULL DEFAULT false,
  allow_new_registrations boolean NOT NULL DEFAULT true,
  allow_room_creation boolean NOT NULL DEFAULT true,
  allow_public_rooms boolean NOT NULL DEFAULT true,
  max_upload_size_mb integer NOT NULL DEFAULT 50 CHECK (max_upload_size_mb BETWEEN 1 AND 500),
  allow_youtube boolean NOT NULL DEFAULT true,
  allow_direct_links boolean NOT NULL DEFAULT true,
  allow_file_uploads boolean NOT NULL DEFAULT true,
  enable_room_chat boolean NOT NULL DEFAULT true,
  enable_reactions boolean NOT NULL DEFAULT true,
  require_reason_for_sensitive_actions boolean NOT NULL DEFAULT true,
  max_admin_concurrent_sessions integer NOT NULL DEFAULT 5 CHECK (max_admin_concurrent_sessions BETWEEN 1 AND 20),
  admin_ip_allowlist text[] NOT NULL DEFAULT '{}'::text[],
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES app_auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_settings FROM PUBLIC, anon, authenticated;

INSERT INTO public.platform_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
