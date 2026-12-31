-- ============================================================================
-- CoWatch Custom Auth — Phase 7 ROLLBACK (Verbatim Restoration from Baseline)
-- ============================================================================
-- Restores all 10 public FKs back to auth.users(id), all 11 public auth.uid()
-- RLS policies captured verbatim from ymsgibplkzuxicwfhefw on 2027-01-01, and
-- pg_cron job #1 back to its original command.
-- ============================================================================

-- ── 1. Restore pg_cron job #1 ───────────────────────────────────────────────
SELECT cron.alter_job(1, command := ' SELECT delete_unconfirmed_users(); ');

-- ── 2. Restore all 10 public FKs to auth.users(id) ──────────────────────────
ALTER TABLE public.abuse_reports
  DROP CONSTRAINT IF EXISTS abuse_reports_reporter_user_id_fkey,
  ADD CONSTRAINT abuse_reports_reporter_user_id_fkey
    FOREIGN KEY (reporter_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.abuse_reports
  DROP CONSTRAINT IF EXISTS abuse_reports_resolved_by_fkey,
  ADD CONSTRAINT abuse_reports_resolved_by_fkey
    FOREIGN KEY (resolved_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.abuse_reports
  DROP CONSTRAINT IF EXISTS abuse_reports_target_user_id_fkey,
  ADD CONSTRAINT abuse_reports_target_user_id_fkey
    FOREIGN KEY (target_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_audit_logs
  DROP CONSTRAINT IF EXISTS admin_audit_logs_actor_id_fkey,
  ADD CONSTRAINT admin_audit_logs_actor_id_fkey
    FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_members
  DROP CONSTRAINT IF EXISTS admin_members_granted_by_fkey,
  ADD CONSTRAINT admin_members_granted_by_fkey
    FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_members
  DROP CONSTRAINT IF EXISTS admin_members_revoked_by_fkey,
  ADD CONSTRAINT admin_members_revoked_by_fkey
    FOREIGN KEY (revoked_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.admin_members
  DROP CONSTRAINT IF EXISTS admin_members_user_id_fkey,
  ADD CONSTRAINT admin_members_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.feedback
  DROP CONSTRAINT IF EXISTS feedback_reviewer_id_fkey,
  ADD CONSTRAINT feedback_reviewer_id_fkey
    FOREIGN KEY (reviewer_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.feedback
  DROP CONSTRAINT IF EXISTS feedback_user_id_fkey,
  ADD CONSTRAINT feedback_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_id_fkey,
  ADD CONSTRAINT profiles_id_fkey
    FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- ── 3. Restore all 11 public auth.uid() RLS policies verbatim ───────────────
CREATE POLICY "Users view own account limits"
  ON public.account_room_limits FOR SELECT TO authenticated
  USING ((( SELECT auth.uid() AS uid) = account_id));

CREATE POLICY "Users view own room usage"
  ON public.account_room_usage FOR SELECT TO authenticated
  USING ((( SELECT auth.uid() AS uid) = account_id));

CREATE POLICY "Users select own preferences"
  ON public.notification_preferences FOR SELECT TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Users update own preferences"
  ON public.notification_preferences FOR UPDATE TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)))
  WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Users select own notifications"
  ON public.notifications FOR SELECT TO authenticated
  USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK ((( SELECT auth.uid() AS uid) = id));

CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING ((id = ( SELECT auth.uid() AS uid)))
  WITH CHECK ((id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING ((( SELECT auth.uid() AS uid) = id));

CREATE POLICY "Users can read their own room admissions"
  ON public.room_admissions FOR SELECT TO authenticated
  USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "Users can view their targeted or created invitations"
  ON public.room_invitations FOR SELECT TO authenticated
  USING (((( SELECT auth.uid() AS uid) = inviter_id) OR (( SELECT auth.uid() AS uid) = target_user_id)));

CREATE POLICY "Users can view their own rooms"
  ON public.rooms FOR SELECT TO public
  USING ((( SELECT auth.uid() AS uid) = owner_id));
