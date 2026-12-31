-- ============================================================================
-- Migration: 20261231_cleanup_room_quota_events.sql
-- Purpose:   Index room_quota_events(created_at), add bounded retention RPC
--            public.purge_old_room_quota_events(), and schedule daily pg_cron
--            cleanup (30-day retention, 1,000-row batch cap, idempotent).
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_room_quota_events_created_at
  ON public.room_quota_events (created_at);

CREATE OR REPLACE FUNCTION public.purge_old_room_quota_events(
  p_retention_days integer DEFAULT 30,
  p_batch_limit integer DEFAULT 1000
)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF p_retention_days < 7 OR p_batch_limit < 1 OR p_batch_limit > 10000 THEN
    RAISE EXCEPTION 'INVALID_PURGE_PARAMETERS';
  END IF;

  WITH candidates AS (
    SELECT id
    FROM public.room_quota_events
    WHERE created_at < clock_timestamp() - make_interval(days => p_retention_days)
    ORDER BY created_at ASC
    LIMIT p_batch_limit
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.room_quota_events r
  USING candidates c
  WHERE r.id = c.id;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_old_room_quota_events(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_old_room_quota_events(integer, integer) TO service_role;

DO $$
DECLARE
  v_existing_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    SELECT jobid INTO v_existing_job_id
    FROM cron.job
    WHERE jobname = 'purge-old-room-quota-events-daily'
    LIMIT 1;

    IF v_existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_existing_job_id);
    END IF;

    PERFORM cron.schedule(
      'purge-old-room-quota-events-daily',
      '30 3 * * *',
      $job$SELECT public.purge_old_room_quota_events(30, 1000);$job$
    );
  ELSE
    RAISE EXCEPTION 'pg_cron extension is not installed';
  END IF;
END $$;
