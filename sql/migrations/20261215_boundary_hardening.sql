-- Forward migration: 20261215_boundary_hardening.sql
-- 1. Revoke accidental PUBLIC/anon/authenticated EXECUTE grants on SECURITY DEFINER
--    room RPCs recreated in 20261211_room_access_policy_canonical.sql.
-- 2. Enable RLS with explicit server-only deny policy on room_migration_checkpoint.
-- 3. Remove unused rooms and room_messages tables from supabase_realtime publication
--    (frontend Realtime only subscribes to public.profiles).

REVOKE ALL ON FUNCTION public.create_room_authoritative(
  uuid, text, text, text, text, text, text, text, text, boolean, timestamp with time zone, integer, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_room_authoritative(
  uuid, text, text, text, text, text, text, text, text, boolean, timestamp with time zone, integer, text, text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.create_room_authoritative(
  uuid, uuid, text, text, text, text, text, text, text, boolean, timestamp with time zone, integer, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_room_authoritative(
  uuid, uuid, text, text, text, text, text, text, text, boolean, timestamp with time zone, integer, text, text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.update_room_metadata_authoritative(
  uuid, uuid, text, text, boolean, text, text, text, text, boolean, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_room_metadata_authoritative(
  uuid, uuid, text, text, boolean, text, text, text, text, boolean, text
) TO service_role;

REVOKE ALL ON FUNCTION public.update_room_metadata_authoritative(
  uuid, text, text, text, boolean, text, text, text, text, boolean, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_room_metadata_authoritative(
  uuid, text, text, text, boolean, text, text, text, text, boolean, text
) TO service_role;

ALTER TABLE IF EXISTS public.room_migration_checkpoint ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "room_migration_checkpoint_deny_client_access" ON public.room_migration_checkpoint;

CREATE POLICY "room_migration_checkpoint_deny_client_access"
  ON public.room_migration_checkpoint
  FOR ALL
  TO public
  USING (false)
  WITH CHECK (false);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'rooms'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.rooms;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'room_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.room_messages;
  END IF;
END $$;
