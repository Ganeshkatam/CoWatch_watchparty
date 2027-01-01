-- ============================================================================
-- Rollback: 20270101_add_app_auth_user_dob_down.sql
-- Purpose:  Remove app_auth.users.date_of_birth column and constraint.
-- ============================================================================

ALTER TABLE app_auth.users
  DROP CONSTRAINT IF EXISTS app_auth_users_dob_valid_check;

ALTER TABLE app_auth.users
  DROP COLUMN IF EXISTS date_of_birth;
