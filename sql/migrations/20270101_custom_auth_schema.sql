-- ============================================================================
-- CoWatch Custom Auth — Phase 1: Non-Exposed `app_auth` Schema & Backfill
-- ============================================================================
-- Purpose:
--   Creates a dedicated, non-PostgREST-exposed PostgreSQL schema (`app_auth`)
--   to move CoWatch authentication off Supabase Auth while preserving all
--   existing user UUIDs, identities, profile provisioning, and email-domain
--   policy checks.
--
-- Safety:
--   - Strictly ADDITIVE: does NOT modify `auth.users`, existing public FKs,
--     RLS policies, or `pg_cron` job #1.
--   - Idempotent (`IF NOT EXISTS`, `DROP TRIGGER IF EXISTS`, `ON CONFLICT DO NOTHING`).
--   - Invisible to `anon` and `authenticated` roles (zero grants + RLS enabled).
--   - Policy #1 locked: preserves existing `$2a$/$2b$` hashes as `bcrypt_legacy`
--     for one-time transparent upgrade to `scrypt` on next login.
--
-- Note: Validate with a rolled-back transaction dry run before applying live.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS app_auth;

REVOKE ALL ON SCHEMA app_auth FROM PUBLIC;
REVOKE ALL ON SCHEMA app_auth FROM anon;
REVOKE ALL ON SCHEMA app_auth FROM authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA app_auth REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA app_auth REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA app_auth REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ── 1. Core Users ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS app_auth.users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL,
  email_verified_at  timestamptz,
  password_hash      text,
  password_algo      text CHECK (password_algo IS NULL OR password_algo IN ('scrypt', 'bcrypt_legacy')),
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  disabled_at        timestamptz,
  disabled_reason    text,
  last_sign_in_at    timestamptz,
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT app_auth_users_password_consistency CHECK (
    (password_hash IS NULL AND password_algo IS NULL)
    OR (password_hash IS NOT NULL AND password_algo IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_auth_users_email_lower
  ON app_auth.users (lower(email));

CREATE INDEX IF NOT EXISTS idx_app_auth_users_unconfirmed_cleanup
  ON app_auth.users (created_at)
  WHERE email_verified_at IS NULL;

-- ── 2. Identities (Email / Google OAuth) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS app_auth.identities (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES app_auth.users(id) ON DELETE CASCADE,
  provider         text NOT NULL CHECK (provider IN ('email', 'google')),
  provider_user_id text NOT NULL,
  provider_email   text,
  last_sign_in_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT app_auth_identities_provider_uid_key UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_app_auth_identities_user_id
  ON app_auth.identities (user_id);

-- ── 3. Sessions (Rotating Refresh Tokens + Family Reuse Detection) ──────────
CREATE TABLE IF NOT EXISTS app_auth.sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES app_auth.users(id) ON DELETE CASCADE,
  family_id          uuid NOT NULL,
  audience           text NOT NULL CHECK (audience IN ('customer', 'admin')),
  refresh_token_hash text NOT NULL UNIQUE,
  replaced_by_id     uuid REFERENCES app_auth.sessions(id) ON DELETE SET NULL,
  user_agent         text,
  ip_address         text,
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz,
  last_used_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_app_auth_sessions_user_id
  ON app_auth.sessions (user_id);

CREATE INDEX IF NOT EXISTS idx_app_auth_sessions_family_id
  ON app_auth.sessions (family_id);

CREATE INDEX IF NOT EXISTS idx_app_auth_sessions_replaced_by_id
  ON app_auth.sessions (replaced_by_id)
  WHERE replaced_by_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_auth_sessions_active_expiry
  ON app_auth.sessions (expires_at)
  WHERE revoked_at IS NULL;

-- ── 4. Single-Use Tokens (Email Verify / Password Reset / Email Change) ─────
CREATE TABLE IF NOT EXISTS app_auth.tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES app_auth.users(id) ON DELETE CASCADE,
  purpose       text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password', 'change_email')),
  token_hash    text NOT NULL UNIQUE,
  pending_email text,
  expires_at    timestamptz NOT NULL,
  consumed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_app_auth_tokens_user_id
  ON app_auth.tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_app_auth_tokens_unconsumed_expiry
  ON app_auth.tokens (expires_at)
  WHERE consumed_at IS NULL;

-- ── Defense-in-depth: enable RLS & revoke client grants on every table ──────
ALTER TABLE app_auth.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA app_auth FROM PUBLIC, anon, authenticated;

-- ── 5. Domain Policy Trigger (mirrors live public.check_user_email_domain) ──
CREATE OR REPLACE FUNCTION app_auth.check_user_email_domain()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  normalized_email text;
  email_domain text;
BEGIN
  normalized_email := lower(trim(coalesce(NEW.email, '')));

  IF normalized_email = ''
     OR position('@' IN normalized_email) <= 1
     OR position('@' IN substring(normalized_email FROM position('@' IN normalized_email) + 1)) > 0
     OR normalized_email ~ '[[:space:]]'
  THEN
    RAISE EXCEPTION 'Email provider is not supported.';
  END IF;

  email_domain := split_part(normalized_email, '@', 2);

  IF email_domain NOT IN (
    'gmail.com',
    'outlook.com',
    'hotmail.com',
    'live.com',
    'msn.com',
    'yahoo.com',
    'zoho.com',
    'proton.me',
    'protonmail.com'
  ) THEN
    RAISE EXCEPTION 'Email provider is not supported.';
  END IF;

  NEW.email := normalized_email;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_auth.check_user_email_domain() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_app_auth_check_email_domain ON app_auth.users;
CREATE TRIGGER trg_app_auth_check_email_domain
  BEFORE INSERT OR UPDATE OF email ON app_auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.check_user_email_domain();

-- ── 6. Updated-At Trigger ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION app_auth.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_auth.touch_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_app_auth_users_updated_at ON app_auth.users;
CREATE TRIGGER trg_app_auth_users_updated_at
  BEFORE UPDATE ON app_auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.touch_updated_at();

DROP TRIGGER IF EXISTS trg_app_auth_identities_updated_at ON app_auth.identities;
CREATE TRIGGER trg_app_auth_identities_updated_at
  BEFORE UPDATE ON app_auth.identities
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.touch_updated_at();

-- ── 7. Profile Provisioning Trigger (mirrors live public.handle_new_user) ───
CREATE OR REPLACE FUNCTION app_auth.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_default_plan text;
  v_terms_agreed_at timestamptz;
  v_age_verified_at timestamptz;
  v_username text;
BEGIN
  v_default_plan := public.get_default_subscription_plan_id();

  v_terms_agreed_at := COALESCE(
    (NEW.raw_user_meta_data ->> 'terms_agreed_at')::timestamptz,
    clock_timestamp()
  );

  v_age_verified_at := COALESCE(
    (NEW.raw_user_meta_data ->> 'age_verified_at')::timestamptz,
    clock_timestamp()
  );

  v_username := public.generate_unique_username(
    NEW.email,
    NEW.raw_user_meta_data ->> 'username'
  );

  INSERT INTO public.profiles (id, username, avatar_url, display_name, terms_agreed_at, age_verified_at)
  VALUES (
    NEW.id,
    v_username,
    COALESCE(
      NEW.raw_user_meta_data ->> 'avatar_url',
      NEW.raw_user_meta_data ->> 'picture'
    ),
    COALESCE(
      NEW.raw_user_meta_data ->> 'display_name',
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      split_part(NEW.email, '@', 1)
    ),
    v_terms_agreed_at,
    v_age_verified_at
  )
  ON CONFLICT (id) DO UPDATE SET
    avatar_url      = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url),
    display_name    = COALESCE(public.profiles.display_name, EXCLUDED.display_name),
    terms_agreed_at = COALESCE(public.profiles.terms_agreed_at, EXCLUDED.terms_agreed_at),
    age_verified_at = COALESCE(public.profiles.age_verified_at, EXCLUDED.age_verified_at);

  INSERT INTO public.account_room_limits (account_id, plan_id, enabled, created_at, updated_at)
  VALUES (NEW.id, v_default_plan, true, clock_timestamp(), clock_timestamp())
  ON CONFLICT (account_id) DO NOTHING;

  INSERT INTO public.account_room_usage (account_id, total_rooms, watch_rooms, permanent_rooms, updated_at)
  VALUES (NEW.id, 0, 0, 0, clock_timestamp())
  ON CONFLICT (account_id) DO NOTHING;

  PERFORM public.provision_notification_preferences(NEW.id);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_auth.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_app_auth_user_created ON app_auth.users;
CREATE TRIGGER on_app_auth_user_created
  AFTER INSERT ON app_auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.handle_new_user();

-- ── 8. Cleanup Function (mirrors live 7-day retention) ──────────────────────
CREATE OR REPLACE FUNCTION app_auth.delete_unconfirmed_users()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  rec RECORD;
  deleted_count integer := 0;
BEGIN
  FOR rec IN
    SELECT id FROM app_auth.users
    WHERE email_verified_at IS NULL
      AND created_at < now() - interval '7 days'
    LIMIT 100
  LOOP
    DELETE FROM public.rooms WHERE owner_id = rec.id;
    DELETE FROM storage.objects
      WHERE bucket_id = 'avatars'
        AND (name LIKE rec.id::text || '/%');
    DELETE FROM app_auth.users WHERE id = rec.id;
    deleted_count := deleted_count + 1;
  END LOOP;

  -- Also prune expired sessions and consumed/expired tokens older than 30 days
  DELETE FROM app_auth.sessions
    WHERE expires_at < now() - interval '30 days'
       OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days');

  DELETE FROM app_auth.tokens
    WHERE expires_at < now() - interval '7 days'
       OR (consumed_at IS NOT NULL AND consumed_at < now() - interval '7 days');

  RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION app_auth.delete_unconfirmed_users() FROM PUBLIC, anon, authenticated;

-- ── 9. Idempotent Backfill from auth.users & auth.identities ────────────────
INSERT INTO app_auth.users (
  id,
  email,
  email_verified_at,
  password_hash,
  password_algo,
  raw_user_meta_data,
  disabled_at,
  last_sign_in_at,
  created_at,
  updated_at
)
SELECT
  u.id,
  lower(trim(u.email)),
  u.email_confirmed_at,
  NULLIF(u.encrypted_password, ''),
  CASE WHEN NULLIF(u.encrypted_password, '') IS NOT NULL THEN 'bcrypt_legacy' ELSE NULL END,
  COALESCE(u.raw_user_meta_data, '{}'::jsonb),
  CASE WHEN u.banned_until IS NOT NULL AND u.banned_until > now() THEN now() ELSE NULL END,
  u.last_sign_in_at,
  COALESCE(u.created_at, clock_timestamp()),
  COALESCE(u.updated_at, clock_timestamp())
FROM auth.users u
WHERE u.email IS NOT NULL
ON CONFLICT (id) DO NOTHING;

INSERT INTO app_auth.identities (
  id,
  user_id,
  provider,
  provider_user_id,
  provider_email,
  last_sign_in_at,
  created_at,
  updated_at
)
SELECT
  i.id,
  i.user_id,
  i.provider,
  i.provider_id,
  lower(trim(COALESCE(i.email, i.identity_data ->> 'email'))),
  i.last_sign_in_at,
  COALESCE(i.created_at, clock_timestamp()),
  COALESCE(i.updated_at, clock_timestamp())
FROM auth.identities i
INNER JOIN app_auth.users u ON u.id = i.user_id
WHERE i.provider IN ('email', 'google')
ON CONFLICT DO NOTHING;
