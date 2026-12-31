-- ============================================================================
-- CoWatch Custom Auth — Phase 1: Non-Exposed `app_auth` Schema & Backfill
-- ============================================================================
-- Architecture baseline:
--   - Single canonical identity per person (`app_auth.users`), separate admin
--     membership (`public.admin_members` — existing 4 roles preserved for now).
--   - Password hashing: Argon2id (`argon2id`) for all new credentials;
--     `bcrypt_legacy` solely for one-time transparent upgrade on login.
--   - Sessions: Opaque, server-managed PostgreSQL sessions (`cw_sid` /
--     `cw_admin_sid` HttpOnly host-only cookies). Only SHA-256 hashes stored.
--   - MFA: WebAuthn passkeys preferred + AES-256-GCM encrypted TOTP fallback +
--     single-use SHA-256-hashed recovery codes.
--   - Security events: Append-only `app_auth.auth_events` (no secrets/tokens).
--
-- Safety:
--   - Strictly ADDITIVE: does NOT define destructive cleanup functions, does
--     NOT add cron jobs or schedules, and does NOT modify `auth.users`,
--     existing public FKs, `public.admin_members`, RLS policies, or Storage.
--   - Idempotent (`IF NOT EXISTS`, `DROP TRIGGER IF EXISTS`, `ON CONFLICT DO NOTHING`).
--   - Profile provisioning trigger uses `ON CONFLICT (id) DO NOTHING` so it can
--     NEVER overwrite existing customer profile, limit, usage, or pref data.
--   - Invisible to `PUBLIC`, `anon`, and `authenticated` (zero grants + RLS enabled).
--   - Includes explicit backfill reconciliation logging (source, inserted,
--     skipped, and conflicting identity counts).
--
-- DO NOT apply to production without explicit approval.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS app_auth;

REVOKE ALL ON SCHEMA app_auth FROM PUBLIC;
REVOKE ALL ON SCHEMA app_auth FROM anon;
REVOKE ALL ON SCHEMA app_auth FROM authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA app_auth REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA app_auth REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
-- Note: In PostgreSQL, per-schema ALTER DEFAULT PRIVILEGES cannot cancel the
-- built-in global EXECUTE-to-PUBLIC default on new functions. Every function
-- in app_auth MUST explicitly REVOKE ALL FROM PUBLIC, anon, authenticated
-- (enforced below and verified by post-migration assertions).

-- ── 1. Canonical Users ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS app_auth.users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL,
  email_verified_at  timestamptz,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  disabled_at        timestamptz,
  disabled_reason    text CHECK (disabled_reason IS NULL OR char_length(disabled_reason) <= 500),
  last_sign_in_at    timestamptz,
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at         timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_auth_users_email_lower
  ON app_auth.users (lower(email));

CREATE INDEX IF NOT EXISTS idx_app_auth_users_unconfirmed_cleanup
  ON app_auth.users (created_at)
  WHERE email_verified_at IS NULL;

-- ── 2. Password Credentials (separated from canonical identity) ─────────────
CREATE TABLE IF NOT EXISTS app_auth.user_credentials (
  user_id        uuid PRIMARY KEY REFERENCES app_auth.users(id) ON DELETE CASCADE,
  password_hash  text NOT NULL,
  password_algo  text NOT NULL CHECK (password_algo IN ('argon2id', 'bcrypt_legacy')),
  params_version smallint NOT NULL DEFAULT 1 CHECK (params_version >= 1),
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- ── 3. Linked Identities (Email / Google OAuth) ─────────────────────────────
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

-- ── 4. Opaque Server-Managed Sessions (`cw_sid` / `cw_admin_sid`) ───────────
CREATE TABLE IF NOT EXISTS app_auth.user_sessions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES app_auth.users(id) ON DELETE CASCADE,
  audience          text NOT NULL CHECK (audience IN ('customer', 'admin')),
  token_hash        text NOT NULL UNIQUE,
  csrf_token_hash   text NOT NULL,
  mfa_pending       boolean NOT NULL DEFAULT false,
  mfa_verified_at   timestamptz,
  replaced_by_id    uuid REFERENCES app_auth.user_sessions(id) ON DELETE SET NULL,
  user_agent        text CHECK (user_agent IS NULL OR char_length(user_agent) <= 500),
  ip_address        text CHECK (ip_address IS NULL OR char_length(ip_address) <= 100),
  idle_expires_at   timestamptz NOT NULL,
  abs_expires_at    timestamptz NOT NULL,
  last_seen_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at        timestamptz,
  revoked_reason    text CHECK (revoked_reason IS NULL OR char_length(revoked_reason) <= 120),
  created_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT app_auth_sessions_expiry_order CHECK (idle_expires_at <= abs_expires_at),
  CONSTRAINT app_auth_sessions_mfa_consistency CHECK (NOT (mfa_pending AND mfa_verified_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_app_auth_user_sessions_user_id
  ON app_auth.user_sessions (user_id);

CREATE INDEX IF NOT EXISTS idx_app_auth_user_sessions_replaced_by_id
  ON app_auth.user_sessions (replaced_by_id)
  WHERE replaced_by_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_auth_user_sessions_active
  ON app_auth.user_sessions (audience, idle_expires_at, abs_expires_at)
  WHERE revoked_at IS NULL;

-- ── 5. Single-Use Challenges (purpose-specific CHECK constraints) ───────────
CREATE TABLE IF NOT EXISTS app_auth.auth_challenges (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid REFERENCES app_auth.users(id) ON DELETE CASCADE,
  purpose        text NOT NULL CHECK (
                   purpose IN ('verify_email', 'reset_password', 'change_email', 'webauthn_register', 'webauthn_auth')
                 ),
  token_hash     text NOT NULL UNIQUE,
  pending_email  text,
  challenge_data jsonb,
  expires_at     timestamptz NOT NULL,
  consumed_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT app_auth_challenges_expiry_order CHECK (expires_at > created_at),
  CONSTRAINT app_auth_challenges_consumed_order CHECK (consumed_at IS NULL OR consumed_at >= created_at),
  CONSTRAINT app_auth_challenges_purpose_shape CHECK (
    (purpose IN ('verify_email', 'reset_password')
      AND user_id IS NOT NULL
      AND pending_email IS NULL
      AND challenge_data IS NULL)
    OR
    (purpose = 'change_email'
      AND user_id IS NOT NULL
      AND pending_email IS NOT NULL
      AND position('@' IN pending_email) > 1
      AND pending_email = lower(trim(pending_email))
      AND challenge_data IS NULL)
    OR
    (purpose = 'webauthn_register'
      AND user_id IS NOT NULL
      AND pending_email IS NULL
      AND challenge_data IS NOT NULL
      AND jsonb_typeof(challenge_data) = 'object')
    OR
    (purpose = 'webauthn_auth'
      AND pending_email IS NULL
      AND challenge_data IS NOT NULL
      AND jsonb_typeof(challenge_data) = 'object')
  )
);

CREATE INDEX IF NOT EXISTS idx_app_auth_challenges_user_id
  ON app_auth.auth_challenges (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_auth_challenges_unconsumed_expiry
  ON app_auth.auth_challenges (expires_at)
  WHERE consumed_at IS NULL;

-- ── 6. Authenticators (WebAuthn Passkeys + Encrypted TOTP Fallback) ─────────
CREATE TABLE IF NOT EXISTS app_auth.user_authenticators (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES app_auth.users(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('webauthn', 'totp')),
  device_name       text NOT NULL DEFAULT 'Authenticator' CHECK (char_length(device_name) <= 100),
  -- WebAuthn fields
  credential_id     text,
  public_key        bytea,
  sign_count        bigint NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  transports        text[] NOT NULL DEFAULT ARRAY[]::text[],
  -- TOTP fields (AES-256-GCM encrypted secret; never plaintext)
  secret_ciphertext bytea,
  secret_iv         bytea,
  secret_auth_tag   bytea,
  key_version       smallint,
  last_used_step    bigint,
  -- Lifecycle
  verified_at       timestamptz,
  last_used_at      timestamptz,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT app_auth_authenticators_kind_check CHECK (
    (kind = 'webauthn'
      AND credential_id IS NOT NULL
      AND public_key IS NOT NULL
      AND secret_ciphertext IS NULL
      AND secret_iv IS NULL
      AND secret_auth_tag IS NULL
      AND key_version IS NULL)
    OR
    (kind = 'totp'
      AND secret_ciphertext IS NOT NULL
      AND secret_iv IS NOT NULL
      AND secret_auth_tag IS NOT NULL
      AND key_version IS NOT NULL
      AND credential_id IS NULL
      AND public_key IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_app_auth_authenticators_user_id
  ON app_auth.user_authenticators (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_auth_authenticators_credential_id
  ON app_auth.user_authenticators (credential_id)
  WHERE credential_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_auth_authenticators_active_totp
  ON app_auth.user_authenticators (user_id)
  WHERE kind = 'totp' AND revoked_at IS NULL;

-- ── 7. Single-Use Hashed MFA Recovery Codes ─────────────────────────────────
CREATE TABLE IF NOT EXISTS app_auth.recovery_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES app_auth.users(id) ON DELETE CASCADE,
  batch_id    uuid NOT NULL,
  code_hash   text NOT NULL UNIQUE,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_app_auth_recovery_codes_user_active
  ON app_auth.recovery_codes (user_id)
  WHERE consumed_at IS NULL;

-- ── 8. Append-Only Security Event History (no secrets/tokens/codes) ─────────
CREATE TABLE IF NOT EXISTS app_auth.auth_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid, -- intentionally no FK so append-only history survives account deletion
  session_id uuid,
  event_type text NOT NULL CHECK (char_length(event_type) BETWEEN 2 AND 80),
  audience   text CHECK (audience IS NULL OR audience IN ('customer', 'admin')),
  ip_address text CHECK (ip_address IS NULL OR char_length(ip_address) <= 100),
  user_agent text CHECK (user_agent IS NULL OR char_length(user_agent) <= 500),
  metadata   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_app_auth_events_user_created
  ON app_auth.auth_events (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_auth_events_type_created
  ON app_auth.auth_events (event_type, created_at DESC);

-- ── Defense-in-depth: enable RLS & revoke client grants on every table ──────
ALTER TABLE app_auth.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.user_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.auth_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.user_authenticators ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.auth_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA app_auth FROM PUBLIC, anon, authenticated;

-- ── 9. Append-Only Guard for auth_events ────────────────────────────────────
CREATE OR REPLACE FUNCTION app_auth.prevent_auth_events_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  RAISE EXCEPTION 'app_auth.auth_events is append-only';
END;
$$;

REVOKE ALL ON FUNCTION app_auth.prevent_auth_events_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_app_auth_events_append_only ON app_auth.auth_events;
CREATE TRIGGER trg_app_auth_events_append_only
  BEFORE UPDATE OR DELETE ON app_auth.auth_events
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.prevent_auth_events_mutation();

DROP TRIGGER IF EXISTS trg_app_auth_events_no_truncate ON app_auth.auth_events;
CREATE TRIGGER trg_app_auth_events_no_truncate
  BEFORE TRUNCATE ON app_auth.auth_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION app_auth.prevent_auth_events_mutation();
-- Note: Triggers block row-level UPDATE/DELETE and statement-level TRUNCATE.
-- Privileged owner/superuser DDL (DROP TRIGGER / DISABLE TRIGGER) is outside
-- trigger-level enforcement and must be governed by DB role separation.

-- ── 10. Email Domain Policy Trigger (mirrors live check_user_email_domain) ──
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

-- ── 11. Updated-At Trigger ──────────────────────────────────────────────────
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

DROP TRIGGER IF EXISTS trg_app_auth_credentials_updated_at ON app_auth.user_credentials;
CREATE TRIGGER trg_app_auth_credentials_updated_at
  BEFORE UPDATE ON app_auth.user_credentials
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.touch_updated_at();

DROP TRIGGER IF EXISTS trg_app_auth_identities_updated_at ON app_auth.identities;
CREATE TRIGGER trg_app_auth_identities_updated_at
  BEFORE UPDATE ON app_auth.identities
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.touch_updated_at();

DROP TRIGGER IF EXISTS trg_app_auth_authenticators_updated_at ON app_auth.user_authenticators;
CREATE TRIGGER trg_app_auth_authenticators_updated_at
  BEFORE UPDATE ON app_auth.user_authenticators
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.touch_updated_at();

-- ── 12. Profile Provisioning Trigger (strictly non-destructive) ─────────────
-- Uses ON CONFLICT DO NOTHING everywhere so existing customer profiles, room
-- limits, room usage, and notification preferences can NEVER be overwritten.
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
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id)
     AND EXISTS (SELECT 1 FROM public.account_room_limits WHERE account_id = NEW.id)
     AND EXISTS (SELECT 1 FROM public.account_room_usage WHERE account_id = NEW.id)
     AND EXISTS (SELECT 1 FROM public.notification_preferences WHERE user_id = NEW.id)
  THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN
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
    ON CONFLICT (id) DO NOTHING;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.account_room_limits WHERE account_id = NEW.id) THEN
    v_default_plan := public.get_default_subscription_plan_id();
    INSERT INTO public.account_room_limits (account_id, plan_id, enabled, created_at, updated_at)
    VALUES (NEW.id, v_default_plan, true, clock_timestamp(), clock_timestamp())
    ON CONFLICT (account_id) DO NOTHING;
  END IF;

  INSERT INTO public.account_room_usage (account_id, total_rooms, watch_rooms, permanent_rooms, updated_at)
  VALUES (NEW.id, 0, 0, 0, clock_timestamp())
  ON CONFLICT (account_id) DO NOTHING;

  -- Explicitly guard notification_preferences so existing customized rows are
  -- never passed to provision_notification_preferences() even if its body changes.
  IF NOT EXISTS (SELECT 1 FROM public.notification_preferences WHERE user_id = NEW.id) THEN
    PERFORM public.provision_notification_preferences(NEW.id);
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_auth.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_app_auth_user_created ON app_auth.users;
CREATE TRIGGER on_app_auth_user_created
  AFTER INSERT ON app_auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app_auth.handle_new_user();

-- Note: Destructive account/token cleanup and cron scheduling are intentionally
-- EXCLUDED from Phase 1. They will be introduced separately at cutover.

-- ── 12b. Schema-Shape Guard (rejects incompatible pre-existing app_auth) ────
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(req.tbl || '.' || req.col, ', ' ORDER BY req.tbl, req.col)
  INTO v_missing
  FROM (VALUES
    ('users', 'id'), ('users', 'email'), ('users', 'email_verified_at'), ('users', 'disabled_at'),
    ('user_credentials', 'user_id'), ('user_credentials', 'password_hash'), ('user_credentials', 'password_algo'), ('user_credentials', 'params_version'),
    ('identities', 'user_id'), ('identities', 'provider'), ('identities', 'provider_user_id'),
    ('user_sessions', 'id'), ('user_sessions', 'token_hash'), ('user_sessions', 'csrf_token_hash'), ('user_sessions', 'mfa_pending'), ('user_sessions', 'idle_expires_at'), ('user_sessions', 'abs_expires_at'),
    ('auth_challenges', 'purpose'), ('auth_challenges', 'token_hash'), ('auth_challenges', 'pending_email'), ('auth_challenges', 'challenge_data'),
    ('user_authenticators', 'kind'), ('user_authenticators', 'credential_id'), ('user_authenticators', 'secret_ciphertext'), ('user_authenticators', 'secret_iv'), ('user_authenticators', 'secret_auth_tag'),
    ('recovery_codes', 'user_id'), ('recovery_codes', 'batch_id'), ('recovery_codes', 'code_hash'), ('recovery_codes', 'consumed_at'),
    ('auth_events', 'event_type'), ('auth_events', 'metadata'), ('auth_events', 'created_at')
  ) AS req(tbl, col)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'app_auth'
      AND c.table_name = req.tbl
      AND c.column_name = req.col
  );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Incompatible pre-existing app_auth schema; missing required columns: %', v_missing;
  END IF;
END;
$$;

-- ── 13. Idempotent Backfill with Explicit Reconciliation Counters ───────────
DO $$
DECLARE
  v_users_source int;
  v_users_excluded_no_email int;
  v_users_inserted int;
  v_users_skipped int;
  v_creds_source int;
  v_creds_excluded_no_user int;
  v_creds_inserted int;
  v_creds_skipped int;
  v_ids_source int;
  v_ids_excluded_no_user int;
  v_ids_inserted int;
  v_ids_skipped int;
  v_id_conflicts int;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE email IS NULL)
  INTO v_users_source, v_users_excluded_no_email
  FROM auth.users;

  INSERT INTO app_auth.users (
    id, email, email_verified_at, raw_user_meta_data,
    disabled_at, last_sign_in_at, created_at, updated_at
  )
  SELECT
    u.id,
    lower(trim(u.email)),
    u.email_confirmed_at,
    COALESCE(u.raw_user_meta_data, '{}'::jsonb),
    CASE WHEN u.banned_until IS NOT NULL AND u.banned_until > now() THEN now() ELSE NULL END,
    u.last_sign_in_at,
    COALESCE(u.created_at, clock_timestamp()),
    COALESCE(u.updated_at, clock_timestamp())
  FROM auth.users u
  WHERE u.email IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_users_inserted = ROW_COUNT;
  v_users_skipped := (v_users_source - v_users_excluded_no_email) - v_users_inserted;

  SELECT count(*),
         count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM app_auth.users au WHERE au.id = u.id))
  INTO v_creds_source, v_creds_excluded_no_user
  FROM auth.users u
  WHERE NULLIF(u.encrypted_password, '') IS NOT NULL;

  INSERT INTO app_auth.user_credentials (
    user_id, password_hash, password_algo, params_version, created_at, updated_at
  )
  SELECT
    u.id,
    u.encrypted_password,
    'bcrypt_legacy',
    1,
    COALESCE(u.created_at, clock_timestamp()),
    COALESCE(u.updated_at, clock_timestamp())
  FROM auth.users u
  INNER JOIN app_auth.users au ON au.id = u.id
  WHERE NULLIF(u.encrypted_password, '') IS NOT NULL
  ON CONFLICT (user_id) DO NOTHING;
  GET DIAGNOSTICS v_creds_inserted = ROW_COUNT;
  v_creds_skipped := (v_creds_source - v_creds_excluded_no_user) - v_creds_inserted;

  SELECT count(*),
         count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM app_auth.users au WHERE au.id = i.user_id))
  INTO v_ids_source, v_ids_excluded_no_user
  FROM auth.identities i
  WHERE i.provider IN ('email', 'google');

  SELECT count(*) INTO v_id_conflicts
  FROM auth.identities i
  INNER JOIN app_auth.identities ai
    ON ai.provider = i.provider
   AND ai.provider_user_id = i.provider_id
   AND ai.user_id <> i.user_id
  WHERE i.provider IN ('email', 'google');

  IF v_id_conflicts > 0 THEN
    RAISE EXCEPTION 'Backfill conflict detected: % identity row(s) map to a different user_id', v_id_conflicts;
  END IF;

  INSERT INTO app_auth.identities (
    id, user_id, provider, provider_user_id, provider_email,
    last_sign_in_at, created_at, updated_at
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
  INNER JOIN app_auth.users au ON au.id = i.user_id
  WHERE i.provider IN ('email', 'google')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_ids_inserted = ROW_COUNT;
  v_ids_skipped := (v_ids_source - v_ids_excluded_no_user) - v_ids_inserted;

  RAISE NOTICE 'RECONCILE users: source=%, excluded_no_email=%, inserted=%, skipped=%', v_users_source, v_users_excluded_no_email, v_users_inserted, v_users_skipped;
  RAISE NOTICE 'RECONCILE credentials: source=%, excluded_no_user=%, inserted=%, skipped=%', v_creds_source, v_creds_excluded_no_user, v_creds_inserted, v_creds_skipped;
  RAISE NOTICE 'RECONCILE identities: source=%, excluded_no_user=%, inserted=%, skipped=%, conflicts=%', v_ids_source, v_ids_excluded_no_user, v_ids_inserted, v_ids_skipped, v_id_conflicts;
END;
$$;
