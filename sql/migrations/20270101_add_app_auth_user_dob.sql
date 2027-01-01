-- ============================================================================
-- Migration: 20270101_add_app_auth_user_dob.sql
-- Purpose:   Store validated user date_of_birth inside the non-exposed
--            app_auth.users table (RLS enabled, zero grants to PUBLIC/anon/
--            authenticated). Nullable so existing backfilled accounts remain
--            valid without fabricated dates.
-- ============================================================================

ALTER TABLE app_auth.users
  ADD COLUMN IF NOT EXISTS date_of_birth date;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'app_auth_users_dob_valid_check'
      AND conrelid = 'app_auth.users'::regclass
  ) THEN
    ALTER TABLE app_auth.users
      ADD CONSTRAINT app_auth_users_dob_valid_check
      CHECK (date_of_birth IS NULL OR (date_of_birth >= DATE '1900-01-01' AND date_of_birth <= CURRENT_DATE));
  END IF;
END $$;

COMMENT ON COLUMN app_auth.users.date_of_birth IS
  'Validated user date of birth (18+ enforced on custom-auth registration). Strictly internal to app_auth; never exposed via public profiles, session responses, or auth events.';
