-- ============================================================================
-- Recovery / Rollback Script: 20261231_audit_remediation_down.sql
-- Purpose:   Restores the exact live PostgreSQL 17.12 state captured from
--            ymsgibplkzuxicwfhefw prior to 20261231_audit_remediation.sql.
-- Note:      Do NOT execute on production unless rolling back the migration.
--            Wrap in BEGIN; ... COMMIT; (all statements are transactional).
--            WARNING: Restoring feedback/profiles/rooms/public_profiles grants
--            and legacy policies re-opens the audit-identified PostgREST bypass
--            and public profile enumeration surfaces.
-- ============================================================================

-- 7. Restore public.public_profiles view options & grants (exact captured state)
ALTER VIEW public.public_profiles SET (security_invoker = false);
GRANT SELECT ON TABLE public.public_profiles TO anon, authenticated;

-- 6. Drop purge_expired_invitations()
DROP FUNCTION IF EXISTS public.purge_expired_invitations(integer, integer);

-- 5. Drop the 8 added foreign-key covering indexes
DROP INDEX IF EXISTS public.idx_abuse_reports_resolved_by;
DROP INDEX IF EXISTS public.idx_account_room_limits_plan_id;
DROP INDEX IF EXISTS public.idx_feedback_reviewer_id;
DROP INDEX IF EXISTS public.idx_notifications_type;
DROP INDEX IF EXISTS public.idx_room_admissions_user_id;
DROP INDEX IF EXISTS public.idx_room_bans_user_id_fk;
DROP INDEX IF EXISTS public.idx_room_invitations_accepted_by_user_id;
DROP INDEX IF EXISTS public.idx_room_messages_user_id;

-- 4. Restore the 8 exact legacy storage.objects policies (captured from pg_policies)
DROP POLICY IF EXISTS "Avatar images are publicly accessible." ON storage.objects;
CREATE POLICY "Avatar images are publicly accessible." ON storage.objects
  AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'avatars'::text));

DROP POLICY IF EXISTS "Public Access to room_covers" ON storage.objects;
CREATE POLICY "Public Access to room_covers" ON storage.objects
  AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'room_covers'::text));

DROP POLICY IF EXISTS "Users can delete avatars in their own folder." ON storage.objects;
CREATE POLICY "Users can delete avatars in their own folder." ON storage.objects
  AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

DROP POLICY IF EXISTS "Users can delete their own room covers" ON storage.objects;
CREATE POLICY "Users can delete their own room covers" ON storage.objects
  AS PERMISSIVE FOR DELETE TO public
  USING (((bucket_id = 'room_covers'::text) AND (auth.role() = 'authenticated'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

DROP POLICY IF EXISTS "Users can update avatars in their own folder." ON storage.objects;
CREATE POLICY "Users can update avatars in their own folder." ON storage.objects
  AS PERMISSIVE FOR UPDATE TO public
  USING (((bucket_id = 'avatars'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

DROP POLICY IF EXISTS "Users can update their own room covers" ON storage.objects;
CREATE POLICY "Users can update their own room covers" ON storage.objects
  AS PERMISSIVE FOR UPDATE TO public
  USING (((bucket_id = 'room_covers'::text) AND (auth.role() = 'authenticated'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

DROP POLICY IF EXISTS "Users can upload avatars to their own folder." ON storage.objects;
CREATE POLICY "Users can upload avatars to their own folder." ON storage.objects
  AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

DROP POLICY IF EXISTS "Users can upload their own room covers" ON storage.objects;
CREATE POLICY "Users can upload their own room covers" ON storage.objects
  AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((bucket_id = 'room_covers'::text) AND (auth.role() = 'authenticated'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

-- 3. Restore exact captured grants & policies on feedback, profiles, and rooms
GRANT INSERT, SELECT ON TABLE public.feedback TO anon, authenticated;
DROP POLICY IF EXISTS feedback_insert_hardened ON public.feedback;
CREATE POLICY feedback_insert_hardened ON public.feedback
  AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((user_id IS NULL) OR ((( SELECT auth.uid() AS uid) IS NOT NULL) AND (user_id = ( SELECT auth.uid() AS uid)))));

DROP POLICY IF EXISTS feedback_select_owner_only ON public.feedback;
CREATE POLICY feedback_select_owner_only ON public.feedback
  AS PERMISSIVE FOR SELECT TO public
  USING (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (user_id = ( SELECT auth.uid() AS uid))));

GRANT INSERT, SELECT, UPDATE ON TABLE public.profiles TO anon;
GRANT SELECT ON TABLE public.rooms TO anon;

-- 2. Restore exact 11-arg update_room_metadata_authoritative overloads & ACLs
DROP FUNCTION IF EXISTS public.update_room_metadata_authoritative(
  uuid, text, text, text, boolean, text, text, text, text, boolean, text, boolean, boolean
);
DROP FUNCTION IF EXISTS public.update_room_metadata_authoritative(
  uuid, uuid, text, text, boolean, text, text, text, text, boolean, text, boolean, boolean
);

CREATE OR REPLACE FUNCTION public.update_room_metadata_authoritative(
  p_account_id uuid,
  p_room_id uuid,
  p_title text,
  p_description text,
  p_is_chat_disabled boolean,
  p_cover_photo text,
  p_passcode_hash text,
  p_owner_passcode text,
  p_passcode_fingerprint text,
  p_clear_passcode boolean DEFAULT false,
  p_access_policy text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  v_now timestamptz := clock_timestamp();
  v_room public.rooms%ROWTYPE;
  v_next_policy text;
BEGIN
  IF p_room_id IS NULL THEN
    RAISE EXCEPTION 'ROOM_ID_REQUIRED';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE "roomId" = p_room_id AND owner_id = p_account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND';
  END IF;

  IF p_access_policy IS NOT NULL AND p_access_policy NOT IN ('open', 'passcode') THEN
    RAISE EXCEPTION 'ACCESS_POLICY_INVALID';
  END IF;

  IF p_clear_passcode OR p_access_policy = 'open' THEN
    IF p_access_policy = 'open' AND p_passcode_hash IS NOT NULL THEN
      RAISE EXCEPTION 'OPEN_ROOM_CANNOT_HAVE_PASSCODE';
    END IF;
    v_next_policy := 'open';
  ELSIF p_passcode_hash IS NOT NULL THEN
    v_next_policy := 'passcode';
  ELSIF p_access_policy = 'passcode' THEN
    IF v_room.passcode IS NULL OR btrim(v_room.passcode) = '' THEN
      RAISE EXCEPTION 'PASSCODE_REQUIRED';
    END IF;
    v_next_policy := 'passcode';
  ELSE
    v_next_policy := v_room.access_policy;
  END IF;

  UPDATE public.rooms
  SET "roomTitle" = COALESCE(p_title, "roomTitle"),
      "roomDescription" = CASE WHEN p_description IS NOT NULL THEN p_description ELSE "roomDescription" END,
      "isChatDisabled" = COALESCE(p_is_chat_disabled, "isChatDisabled"),
      "coverPhoto" = CASE WHEN p_cover_photo IS NOT NULL THEN p_cover_photo ELSE "coverPhoto" END,
      access_policy = v_next_policy,
      passcode = CASE WHEN v_next_policy = 'open' THEN NULL WHEN p_passcode_hash IS NOT NULL THEN p_passcode_hash ELSE passcode END,
      owner_passcode = CASE WHEN v_next_policy = 'open' THEN NULL WHEN p_owner_passcode IS NOT NULL THEN p_owner_passcode ELSE owner_passcode END,
      passcode_fingerprint = CASE WHEN v_next_policy = 'open' THEN NULL WHEN p_passcode_fingerprint IS NOT NULL THEN p_passcode_fingerprint ELSE passcode_fingerprint END,
      "lastUpdateTime" = v_now
  WHERE "roomId" = p_room_id AND owner_id = p_account_id;

  INSERT INTO public.room_lifecycle_events (
    "roomId", actor, event, "previousStatus", "newStatus", reason, timestamp
  )
  VALUES (
    p_room_id,
    p_account_id::text,
    'room.metadata_updated',
    v_room.status,
    v_room.status,
    'settings updated',
    v_now
  );

  RETURN jsonb_build_object(
    'roomId', p_room_id::text,
    'roomTitle', COALESCE(p_title, v_room."roomTitle"),
    'accessPolicy', v_next_policy,
    'coverPhoto', CASE WHEN p_cover_photo IS NOT NULL THEN p_cover_photo ELSE v_room."coverPhoto" END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_room_metadata_authoritative(
  p_account_id uuid,
  p_room_id text,
  p_title text,
  p_description text,
  p_is_chat_disabled boolean,
  p_cover_photo text,
  p_passcode_hash text,
  p_owner_passcode text,
  p_passcode_fingerprint text,
  p_clear_passcode boolean DEFAULT false,
  p_access_policy text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uuid uuid;
BEGIN
  IF p_room_id IS NULL OR trim(p_room_id) = '' THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND';
  END IF;

  IF p_room_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_uuid := p_room_id::uuid;
  ELSE
    SELECT "roomId" INTO v_uuid
    FROM public.rooms
    WHERE ("roomId"::text = p_room_id OR joining_id = p_room_id)
      AND owner_id = p_account_id;

    IF NOT FOUND OR v_uuid IS NULL THEN
      RAISE EXCEPTION 'ROOM_NOT_FOUND';
    END IF;
  END IF;

  RETURN public.update_room_metadata_authoritative(
    p_account_id,
    v_uuid,
    p_title,
    p_description,
    p_is_chat_disabled,
    p_cover_photo,
    p_passcode_hash,
    p_owner_passcode,
    p_passcode_fingerprint,
    p_clear_passcode,
    p_access_policy
  );
END;
$function$;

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

-- 1. Restore exact captured delete_unconfirmed_users() definition & ACL
CREATE OR REPLACE FUNCTION public.delete_unconfirmed_users()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    rec RECORD;
BEGIN
    FOR rec IN
        SELECT id FROM auth.users
        WHERE email_confirmed_at IS NULL AND created_at < now() - interval '7 days'
    LOOP
        -- 1. Delete rooms
        DELETE FROM public.rooms WHERE owner_id = rec.id;

        -- 2. Delete linked accounts (if table exists)
        BEGIN
            EXECUTE 'DELETE FROM public.link_account WHERE uid = $1' USING rec.id::text;
        EXCEPTION
            WHEN undefined_table THEN
                -- Do nothing
        END;

        -- 3. Delete avatars
        DELETE FROM storage.objects
        WHERE bucket_id = 'avatars'
          AND (name LIKE rec.id::text || '/%');

        -- 4. Delete the user
        DELETE FROM auth.users WHERE id = rec.id;
    END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_unconfirmed_users() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_unconfirmed_users() TO service_role;
