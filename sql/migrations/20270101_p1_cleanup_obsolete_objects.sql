-- ============================================================================
-- Migration: 20270101_p1_cleanup_obsolete_objects.sql
-- Purpose:   Remove confirmed obsolete database objects after custom-auth
--            and room-identity migrations completed.
-- Safety:    - public.delete_unconfirmed_users() is unscheduled (cron job 1 now
--              executes app_auth.cleanup_expired_auth_state()) and has zero
--              runtime or pg_proc callers.
--            - public.room_migration_checkpoint completed all 8 table backfills
--              on 2026-11-17 and has zero runtime or pg_proc callers.
--            - auth.users, auth.identities, and their triggers are intentionally
--              PRESERVED for safe AUTH_ENGINE=supabase rollback until formal
--              Supabase Auth decommissioning is authorized.
-- ============================================================================

DROP FUNCTION IF EXISTS public.delete_unconfirmed_users();
DROP TABLE IF EXISTS public.room_migration_checkpoint;
