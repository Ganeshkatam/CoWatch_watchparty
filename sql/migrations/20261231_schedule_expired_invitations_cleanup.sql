-- ============================================================================
-- Migration: 20261231_schedule_expired_invitations_cleanup.sql
-- Purpose:   Index room_invitations(expires_at), purge expired invitations
--            older than 30 days using the bounded RPC, and schedule a daily
--            pg_cron cleanup job (idempotent).
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_room_invitations_expires_at
  ON public.room_invitations (expires_at);

-- Schedule daily cleanup at 03:15 UTC (30-day retention, 500-row batch cap)
DO $$
DECLARE
  v_existing_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    SELECT jobid INTO v_existing_job_id
    FROM cron.job
    WHERE jobname = 'purge-expired-invitations-daily'
    LIMIT 1;

    IF v_existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_existing_job_id);
    END IF;

    PERFORM cron.schedule(
      'purge-expired-invitations-daily',
      '15 3 * * *',
      $job$SELECT public.purge_expired_invitations(30, 500);$job$
    );
  ELSE
    RAISE EXCEPTION 'pg_cron extension is not installed';
  END IF;
END $$;
