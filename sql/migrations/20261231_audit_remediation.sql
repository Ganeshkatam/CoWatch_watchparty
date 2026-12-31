-- ============================================================================
-- Migration: 20261231_audit_remediation.sql
-- Purpose:   Approved security, contract, policy, index, and visibility
--            remediation confirmed against live PostgreSQL 17.12.
-- Note:      Do NOT apply to production without explicit user approval.
--            Incorporates approved Policy Decisions #1 (keep customizable
--            Free-tier 2-4p / 1-4h; live RPC already enforces ceilings) and
--            #4 (lock down public.public_profiles with security_invoker=true).
-- ============================================================================

-- 1. Remove obsolete link_account reference from delete_unconfirmed_users()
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

        -- 2. Delete avatars
        DELETE FROM storage.objects
        WHERE bucket_id = 'avatars'
          AND (name LIKE rec.id::text || '/%');

        -- 3. Delete the user
        DELETE FROM auth.users WHERE id = rec.id;
    END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_unconfirmed_users() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_unconfirmed_users() TO service_role;

-- 2. Fix update_room_metadata_authoritative NULL no-op defect for cover/description
--    Drop the 11-arg overloads to avoid ambiguous resolution when callers omit defaults.
DROP FUNCTION IF EXISTS public.update_room_metadata_authoritative(
  uuid, text, text, text, boolean, text, text, text, text, boolean, text
);
DROP FUNCTION IF EXISTS public.update_room_metadata_authoritative(
  uuid, uuid, text, text, boolean, text, text, text, text, boolean, text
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
  p_access_policy text DEFAULT NULL::text,
  p_clear_cover boolean DEFAULT false,
  p_clear_description boolean DEFAULT false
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
  v_next_description text;
  v_next_cover text;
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

  v_next_description := CASE
    WHEN p_clear_description THEN NULL
    WHEN p_description IS NOT NULL THEN p_description
    ELSE v_room."roomDescription"
  END;

  v_next_cover := CASE
    WHEN p_clear_cover THEN NULL
    WHEN p_cover_photo IS NOT NULL THEN p_cover_photo
    ELSE v_room."coverPhoto"
  END;

  UPDATE public.rooms
  SET "roomTitle" = COALESCE(p_title, "roomTitle"),
      "roomDescription" = v_next_description,
      "isChatDisabled" = COALESCE(p_is_chat_disabled, "isChatDisabled"),
      "coverPhoto" = v_next_cover,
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
    'roomDescription', v_next_description,
    'accessPolicy', v_next_policy,
    'coverPhoto', v_next_cover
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
  p_access_policy text DEFAULT NULL::text,
  p_clear_cover boolean DEFAULT false,
  p_clear_description boolean DEFAULT false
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
    p_access_policy,
    p_clear_cover,
    p_clear_description
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_room_metadata_authoritative(
  uuid, uuid, text, text, boolean, text, text, text, text, boolean, text, boolean, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_room_metadata_authoritative(
  uuid, uuid, text, text, boolean, text, text, text, text, boolean, text, boolean, boolean
) TO service_role;

REVOKE ALL ON FUNCTION public.update_room_metadata_authoritative(
  uuid, text, text, text, boolean, text, text, text, text, boolean, text, boolean, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_room_metadata_authoritative(
  uuid, text, text, text, boolean, text, text, text, text, boolean, text, boolean, boolean
) TO service_role;

-- 3. Close direct PostgREST feedback bypass & remove redundant anon table grants
REVOKE INSERT, SELECT, UPDATE, DELETE ON TABLE public.feedback FROM anon, authenticated;
DROP POLICY IF EXISTS "feedback_insert_hardened" ON public.feedback;
DROP POLICY IF EXISTS "feedback_select_owner_only" ON public.feedback;

REVOKE INSERT, SELECT, UPDATE, DELETE ON TABLE public.profiles FROM anon;
REVOKE INSERT, SELECT, UPDATE, DELETE ON TABLE public.rooms FROM anon;

-- 4. Drop duplicate/legacy storage.objects policies (keep canonical Auth */Public Select policies)
DROP POLICY IF EXISTS "Avatar images are publicly accessible." ON storage.objects;
DROP POLICY IF EXISTS "Public Access to room_covers" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete avatars in their own folder." ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own room covers" ON storage.objects;
DROP POLICY IF EXISTS "Users can update avatars in their own folder." ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own room covers" ON storage.objects;
DROP POLICY IF EXISTS "Users can upload avatars to their own folder." ON storage.objects;
DROP POLICY IF EXISTS "Users can upload their own room covers" ON storage.objects;

-- 5. Add missing foreign-key covering indexes
--    (NOTE: For production rollouts on large tables, run each CREATE INDEX CONCURRENTLY outside a transaction.)
CREATE INDEX IF NOT EXISTS idx_abuse_reports_resolved_by
  ON public.abuse_reports (resolved_by)
  WHERE resolved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_account_room_limits_plan_id
  ON public.account_room_limits (plan_id);

CREATE INDEX IF NOT EXISTS idx_feedback_reviewer_id
  ON public.feedback (reviewer_id)
  WHERE reviewer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_type
  ON public.notifications (type);

CREATE INDEX IF NOT EXISTS idx_room_admissions_user_id
  ON public.room_admissions (user_id);

CREATE INDEX IF NOT EXISTS idx_room_bans_user_id_fk
  ON public.room_bans (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_room_invitations_accepted_by_user_id
  ON public.room_invitations (accepted_by_user_id)
  WHERE accepted_by_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_room_messages_user_id
  ON public.room_messages (user_id);

-- 6. Bounded cleanup function for expired invitations (audit-safe retention window)
CREATE OR REPLACE FUNCTION public.purge_expired_invitations(
  p_retention_days integer DEFAULT 30,
  p_batch_limit integer DEFAULT 500
)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF p_retention_days < 1 OR p_batch_limit < 1 OR p_batch_limit > 5000 THEN
    RAISE EXCEPTION 'INVALID_PURGE_PARAMETERS';
  END IF;

  WITH candidates AS (
    SELECT id
    FROM public.room_invitations
    WHERE expires_at < clock_timestamp() - make_interval(days => p_retention_days)
    ORDER BY expires_at ASC
    LIMIT p_batch_limit
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.room_invitations r
  USING candidates c
  WHERE r.id = c.id;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_expired_invitations(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_invitations(integer, integer) TO service_role;

-- 7. [Approved Decision #4] Restrict public.public_profiles view to backend roles only
--    Verified live: DATABASE_URL connects as `postgres` (owner, rolbypassrls=true) and
--    `service_role` retains SELECT on both public.profiles and public.public_profiles.
--    Zero frontend pages query public_profiles directly; only server/repositories/profileRepository.ts
--    queries it behind authenticated, rate-limited GET /api/users/:userId/public-profile.
REVOKE SELECT ON TABLE public.public_profiles FROM anon, authenticated;
ALTER VIEW public.public_profiles SET (security_invoker = true);

-- ============================================================================
-- [Approved Decision #1] Free-tier room limits (2-4 participants, 1-4 hours)
--   Live public.create_room_authoritative already allows customizable capacity
--   (2..v_entitlement.max_participant_capacity = 4) and duration
--   (<= v_entitlement.max_room_duration_hours = 4h) while enforcing ceilings
--   server-side. No DDL change required.
-- ============================================================================
