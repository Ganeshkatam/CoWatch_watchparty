-- ============================================================================
-- CoWatch Custom Auth — Phase 7: Identity FK Cutover & Legacy RLS Cleanup
-- ============================================================================
-- DO NOT APPLY TO PRODUCTION UNTIL:
--   1. Final delta backfill from auth.users / auth.identities into app_auth is reconciled.
--   2. AUTH_ENGINE=custom and VITE_AUTH_ENGINE=custom are smoke-tested end-to-end
--      (register, verify email, login, Google OAuth, password reset, admin MFA,
--      Socket.IO notifications, avatar/room-cover signed URLs, account delete).
--   3. All remaining customer src/ callers send credentials: 'include' (cw_sid).
--   4. Explicit production cutover authorization is granted.
--
-- Rollback: sql/migrations/20270101_custom_auth_cutover_fks_down.sql
-- Storage Note: storage.objects policies are intentionally NOT touched; backend
--   service_role signed URLs remain independent of Supabase Auth.
-- ============================================================================

-- ── 1. Preflight: abort if ANY referenced user_id is missing from app_auth ──
DO $$
DECLARE
  v_missing int;
BEGIN
  SELECT count(*) INTO v_missing
  FROM (
    SELECT reporter_user_id AS uid FROM public.abuse_reports WHERE reporter_user_id IS NOT NULL
    UNION SELECT resolved_by FROM public.abuse_reports WHERE resolved_by IS NOT NULL
    UNION SELECT target_user_id FROM public.abuse_reports WHERE target_user_id IS NOT NULL
    UNION SELECT actor_id FROM public.admin_audit_logs WHERE actor_id IS NOT NULL
    UNION SELECT granted_by FROM public.admin_members WHERE granted_by IS NOT NULL
    UNION SELECT revoked_by FROM public.admin_members WHERE revoked_by IS NOT NULL
    UNION SELECT user_id FROM public.admin_members WHERE user_id IS NOT NULL
    UNION SELECT reviewer_id FROM public.feedback WHERE reviewer_id IS NOT NULL
    UNION SELECT user_id FROM public.feedback WHERE user_id IS NOT NULL
    UNION SELECT id FROM public.profiles
  ) refs
  LEFT JOIN app_auth.users au ON au.id = refs.uid
  WHERE au.id IS NULL;

  IF v_missing > 0 THEN
    RAISE EXCEPTION 'CUTOVER ABORTED: % referenced user ID(s) are missing from app_auth.users', v_missing;
  END IF;
END;
$$;

-- ── 2. Repoint all 10 public FKs to app_auth.users(id) (exact ON DELETE) ────
ALTER TABLE public.abuse_reports
  DROP CONSTRAINT IF EXISTS abuse_reports_reporter_user_id_fkey,
  ADD CONSTRAINT abuse_reports_reporter_user_id_fkey
    FOREIGN KEY (reporter_user_id) REFERENCES app_auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.abuse_reports
  DROP CONSTRAINT IF EXISTS abuse_reports_resolved_by_fkey,
  ADD CONSTRAINT abuse_reports_resolved_by_fkey
    FOREIGN KEY (resolved_by) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.abuse_reports
  DROP CONSTRAINT IF EXISTS abuse_reports_target_user_id_fkey,
  ADD CONSTRAINT abuse_reports_target_user_id_fkey
    FOREIGN KEY (target_user_id) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_audit_logs
  DROP CONSTRAINT IF EXISTS admin_audit_logs_actor_id_fkey,
  ADD CONSTRAINT admin_audit_logs_actor_id_fkey
    FOREIGN KEY (actor_id) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_members
  DROP CONSTRAINT IF EXISTS admin_members_granted_by_fkey,
  ADD CONSTRAINT admin_members_granted_by_fkey
    FOREIGN KEY (granted_by) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_members
  DROP CONSTRAINT IF EXISTS admin_members_revoked_by_fkey,
  ADD CONSTRAINT admin_members_revoked_by_fkey
    FOREIGN KEY (revoked_by) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_members
  DROP CONSTRAINT IF EXISTS admin_members_user_id_fkey,
  ADD CONSTRAINT admin_members_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES app_auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.feedback
  DROP CONSTRAINT IF EXISTS feedback_reviewer_id_fkey,
  ADD CONSTRAINT feedback_reviewer_id_fkey
    FOREIGN KEY (reviewer_id) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.feedback
  DROP CONSTRAINT IF EXISTS feedback_user_id_fkey,
  ADD CONSTRAINT feedback_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES app_auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_id_fkey,
  ADD CONSTRAINT profiles_id_fkey
    FOREIGN KEY (id) REFERENCES app_auth.users(id) ON DELETE CASCADE;

-- ── 3. Drop obsolete public auth.uid() RLS policies (RLS stays ENABLED!) ────
-- Zero client PostgREST access is permitted (certified by zeroClientDatabase.test.ts).
-- With RLS enabled and these policies removed, anon/authenticated remain fail-closed deny.
DROP POLICY IF EXISTS "Users view own account limits" ON public.account_room_limits;
DROP POLICY IF EXISTS "Users view own room usage" ON public.account_room_usage;
DROP POLICY IF EXISTS "Users select own preferences" ON public.notification_preferences;
DROP POLICY IF EXISTS "Users update own preferences" ON public.notification_preferences;
DROP POLICY IF EXISTS "Users select own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can read their own room admissions" ON public.room_admissions;
DROP POLICY IF EXISTS "Users can view their targeted or created invitations" ON public.room_invitations;
DROP POLICY IF EXISTS "Users can view their own rooms" ON public.rooms;

-- ── 4. Non-destructive expired auth-state maintenance function ──────────────
-- Prunes expired/revoked sessions (>30d) and consumed/expired challenges (>7d).
-- Never deletes user accounts or append-only app_auth.auth_events.
CREATE OR REPLACE FUNCTION app_auth.cleanup_expired_auth_state()
RETURNS TABLE(sessions_deleted integer, challenges_deleted integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_sessions integer := 0;
  v_challenges integer := 0;
BEGIN
  DELETE FROM app_auth.user_sessions
  WHERE abs_expires_at < now() - interval '30 days'
     OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days');
  GET DIAGNOSTICS v_sessions = ROW_COUNT;

  DELETE FROM app_auth.auth_challenges
  WHERE expires_at < now() - interval '7 days'
     OR (consumed_at IS NOT NULL AND consumed_at < now() - interval '7 days');
  GET DIAGNOSTICS v_challenges = ROW_COUNT;

  RETURN QUERY SELECT v_sessions, v_challenges;
END;
$$;

REVOKE ALL ON FUNCTION app_auth.cleanup_expired_auth_state() FROM PUBLIC, anon, authenticated;

-- ── 5. Repoint pg_cron job #1 away from auth.users ──────────────────────────
SELECT cron.alter_job(1, command := 'SELECT app_auth.cleanup_expired_auth_state();');
