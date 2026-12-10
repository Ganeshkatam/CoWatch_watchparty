-- Canonical room access_policy ('open' | 'passcode') migration:
-- 1. Make passcode credential columns nullable so open rooms store NULL credentials.
-- 2. Remove global passcode uniqueness (passcodes are credentials, not room identifiers).
-- 3. Add canonical access_policy column with backfill and credential-consistency CHECK constraints.
-- 4. Allow 'open' in room_admissions.admission_method.
-- 5. Update create_room_authoritative and update_room_metadata_authoritative to enforce access_policy.

ALTER TABLE public.rooms
  ALTER COLUMN passcode DROP NOT NULL,
  ALTER COLUMN owner_passcode DROP NOT NULL,
  ALTER COLUMN passcode_fingerprint DROP NOT NULL;

ALTER TABLE public.rooms
  DROP CONSTRAINT IF EXISTS rooms_passcode_fingerprint_key;

DROP INDEX IF EXISTS public.rooms_passcode_fingerprint_key;

ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS access_policy text;

UPDATE public.rooms
SET access_policy = CASE
  WHEN passcode IS NOT NULL AND passcode <> '' THEN 'passcode'
  ELSE 'open'
END
WHERE access_policy IS NULL;

UPDATE public.rooms
SET passcode = NULL,
    owner_passcode = NULL,
    passcode_fingerprint = NULL
WHERE access_policy = 'open';

ALTER TABLE public.rooms
  ALTER COLUMN access_policy SET DEFAULT 'passcode',
  ALTER COLUMN access_policy SET NOT NULL;

ALTER TABLE public.rooms
  DROP CONSTRAINT IF EXISTS rooms_access_policy_check;

ALTER TABLE public.rooms
  ADD CONSTRAINT rooms_access_policy_check
  CHECK (access_policy IN ('open', 'passcode'));

ALTER TABLE public.rooms
  DROP CONSTRAINT IF EXISTS rooms_access_policy_credentials_check;

ALTER TABLE public.rooms
  ADD CONSTRAINT rooms_access_policy_credentials_check
  CHECK (
    (access_policy = 'open' AND passcode IS NULL AND owner_passcode IS NULL AND passcode_fingerprint IS NULL)
    OR
    (access_policy = 'passcode' AND passcode IS NOT NULL AND passcode <> '')
  );

ALTER TABLE public.room_admissions
  DROP CONSTRAINT IF EXISTS room_admissions_admission_method_check;

ALTER TABLE public.room_admissions
  ADD CONSTRAINT room_admissions_admission_method_check
  CHECK (admission_method IN ('open', 'passcode', 'invite', 'host'));

DROP FUNCTION IF EXISTS public.create_room_authoritative(uuid, text, text, text, text, text, text, text, text, boolean, timestamp with time zone, integer);
DROP FUNCTION IF EXISTS public.create_room_authoritative(uuid, uuid, text, text, text, text, text, text, text, boolean, timestamp with time zone, integer, text, text);
DROP FUNCTION IF EXISTS public.update_room_metadata_authoritative(uuid, text, text, text, boolean, text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.update_room_metadata_authoritative(uuid, uuid, text, text, boolean, text, text, text, text, boolean);

CREATE OR REPLACE FUNCTION public.create_room_authoritative(
  p_account_id uuid,
  p_room_id text,
  p_room_kind text,
  p_room_title text,
  p_room_description text,
  p_passcode_hash text,
  p_owner_passcode text,
  p_passcode_fingerprint text,
  p_cover_photo text,
  p_is_chat_disabled boolean,
  p_expires_at timestamp with time zone,
  p_requested_participants integer DEFAULT NULL::integer,
  p_joining_id text DEFAULT NULL::text,
  p_legacy_room_id text DEFAULT NULL::text,
  p_access_policy text DEFAULT 'passcode'::text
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
    RAISE EXCEPTION 'ROOM_ID_REQUIRED';
  END IF;

  IF p_room_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_uuid := p_room_id::uuid;
  ELSE
    v_uuid := gen_random_uuid();
  END IF;

  RETURN public.create_room_authoritative(
    p_account_id,
    v_uuid,
    p_room_kind,
    p_room_title,
    p_room_description,
    p_passcode_hash,
    p_owner_passcode,
    p_passcode_fingerprint,
    p_cover_photo,
    p_is_chat_disabled,
    p_expires_at,
    p_requested_participants,
    p_joining_id,
    p_legacy_room_id,
    p_access_policy
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_room_authoritative(
  p_account_id uuid,
  p_room_id uuid,
  p_room_kind text,
  p_room_title text,
  p_room_description text,
  p_passcode_hash text,
  p_owner_passcode text,
  p_passcode_fingerprint text,
  p_cover_photo text,
  p_is_chat_disabled boolean,
  p_expires_at timestamp with time zone,
  p_requested_participants integer DEFAULT NULL::integer,
  p_joining_id text DEFAULT NULL::text,
  p_legacy_room_id text DEFAULT NULL::text,
  p_access_policy text DEFAULT 'passcode'::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_is_permanent boolean := (p_room_kind = 'permanent');
  v_access_policy text := COALESCE(p_access_policy, 'passcode');
  v_usage RECORD;
  v_entitlement RECORD;
  v_effective_capacity integer;
  v_effective_expires_at timestamptz;
  v_assigned_joining_id text;
BEGIN
  IF p_room_kind NOT IN ('watch', 'permanent') THEN
    RAISE EXCEPTION 'ROOM_KIND_INVALID';
  END IF;

  IF p_room_id IS NULL THEN
    RAISE EXCEPTION 'ROOM_ID_REQUIRED';
  END IF;

  IF v_access_policy NOT IN ('open', 'passcode') THEN
    RAISE EXCEPTION 'ACCESS_POLICY_INVALID';
  END IF;

  IF v_access_policy = 'open' THEN
    IF p_passcode_hash IS NOT NULL OR p_owner_passcode IS NOT NULL OR p_passcode_fingerprint IS NOT NULL THEN
      RAISE EXCEPTION 'OPEN_ROOM_CANNOT_HAVE_PASSCODE';
    END IF;
  ELSE
    IF p_passcode_hash IS NULL OR btrim(p_passcode_hash) = '' THEN
      RAISE EXCEPTION 'PASSCODE_REQUIRED';
    END IF;
  END IF;

  -- 1. Ensure account usage row exists
  INSERT INTO public.account_room_usage (account_id, updated_at)
  VALUES (p_account_id, v_now)
  ON CONFLICT (account_id) DO NOTHING;

  -- 2. Lock entitlement and usage row in order
  PERFORM 1
  FROM public.account_room_limits
  WHERE account_id = p_account_id
  FOR UPDATE;

  PERFORM 1
  FROM public.account_room_usage
  WHERE account_id = p_account_id
  FOR UPDATE;

  -- 3. Resolve centralized effective entitlement
  SELECT * INTO v_entitlement
  FROM public.resolve_account_entitlement(p_account_id);

  IF NOT v_entitlement.enabled THEN
    INSERT INTO public.room_quota_events(account_id, "roomId", room_kind, event_type, metadata)
    VALUES (p_account_id, p_room_id, p_room_kind, 'REJECTED',
            jsonb_build_object('reason', 'ACCOUNT_ROOMS_DISABLED', 'attempted_room_id', p_room_id::text));
    RAISE EXCEPTION 'ACCOUNT_ROOMS_DISABLED';
  END IF;

  -- 4. Auto-expire overdue rooms for this account
  UPDATE public.rooms
  SET status = 'expired', "endedAt" = v_now
  WHERE owner_id = p_account_id
    AND status IN ('active', 'inactive')
    AND "isPermanent" = false
    AND "expiresAt" IS NOT NULL
    AND "expiresAt" <= v_now;

  -- 5. Count rooms
  SELECT
    count(*)::int AS total,
    count(*) FILTER (WHERE room_kind = 'watch')::int AS watch,
    count(*) FILTER (WHERE room_kind = 'permanent')::int AS permanent
  INTO v_usage
  FROM public.rooms
  WHERE owner_id = p_account_id
    AND status IN ('scheduled', 'active', 'inactive')
    AND ("isPermanent" = true OR "expiresAt" > v_now);

  -- 6. Enforce Total Room Ceiling
  IF v_usage.total >= v_entitlement.max_total_rooms THEN
    INSERT INTO public.room_quota_events(account_id, "roomId", room_kind, event_type, metadata)
    VALUES (p_account_id, p_room_id, p_room_kind, 'REJECTED',
            jsonb_build_object('reason', 'TOTAL_ROOM_LIMIT_EXCEEDED', 'limit', v_entitlement.max_total_rooms, 'current', v_usage.total, 'attempted_room_id', p_room_id::text));
    RAISE EXCEPTION 'TOTAL_ROOM_LIMIT_EXCEEDED';
  END IF;

  -- 7. Enforce Room Kind Sub-Limit
  IF p_room_kind = 'watch' AND v_usage.watch >= v_entitlement.max_watch_rooms THEN
    INSERT INTO public.room_quota_events(account_id, "roomId", room_kind, event_type, metadata)
    VALUES (p_account_id, p_room_id, p_room_kind, 'REJECTED',
            jsonb_build_object('reason', 'KIND_ROOM_LIMIT_EXCEEDED', 'kind', 'watch', 'limit', v_entitlement.max_watch_rooms, 'current', v_usage.watch, 'attempted_room_id', p_room_id::text));
    RAISE EXCEPTION 'WATCH_ROOM_LIMIT_EXCEEDED';
  ELSIF p_room_kind = 'permanent' AND v_usage.permanent >= v_entitlement.max_permanent_rooms THEN
    INSERT INTO public.room_quota_events(account_id, "roomId", room_kind, event_type, metadata)
    VALUES (p_account_id, p_room_id, p_room_kind, 'REJECTED',
            jsonb_build_object('reason', 'KIND_ROOM_LIMIT_EXCEEDED', 'kind', 'permanent', 'limit', v_entitlement.max_permanent_rooms, 'current', v_usage.permanent, 'attempted_room_id', p_room_id::text));
    RAISE EXCEPTION 'PERMANENT_ROOM_LIMIT_EXCEEDED';
  END IF;

  -- 8. Enforce Participant Capacity Cap (customizable within 2..plan ceiling)
  v_effective_capacity := COALESCE(p_requested_participants, v_entitlement.max_participant_capacity);
  IF v_effective_capacity < 2 OR v_effective_capacity > v_entitlement.max_participant_capacity THEN
    RAISE EXCEPTION 'INVALID_PARTICIPANT_CAPACITY';
  END IF;

  -- 9. Enforce Expiration Duration (customizable within 1..plan ceiling)
  IF v_is_permanent THEN
    v_effective_expires_at := NULL;
  ELSE
    IF p_expires_at IS NULL THEN
      v_effective_expires_at := v_now + make_interval(hours => v_entitlement.max_room_duration_hours);
    ELSE
      IF p_expires_at <= v_now THEN
        RAISE EXCEPTION 'INVALID_EXPIRATION_TIME';
      END IF;
      IF p_expires_at > v_now + make_interval(hours => v_entitlement.max_room_duration_hours) THEN
        RAISE EXCEPTION 'ROOM_DURATION_EXCEEDS_PLAN_LIMIT';
      END IF;
      v_effective_expires_at := p_expires_at;
    END IF;
  END IF;

  -- 10. Allocate 10-digit joining ID if not provided
  IF p_joining_id IS NOT NULL AND p_joining_id ~ '^[0-9]{10}$' THEN
    v_assigned_joining_id := p_joining_id;
  ELSE
    v_assigned_joining_id := public.allocate_room_joining_id();
  END IF;

  -- 11. Insert Authoritative Room Row (rooms."roomId" UUID PK)
  INSERT INTO public.rooms (
    "roomId", joining_id,
    "creationTime", "lastUpdateTime", access_policy, passcode, owner_passcode,
    passcode_fingerprint, "roomTitle", "roomDescription", "coverPhoto",
    owner_id, "isSubRoom", status, "startedAt", "expiresAt", "isPermanent",
    "isChatDisabled", room_kind, max_participants
  ) VALUES (
    p_room_id, v_assigned_joining_id,
    v_now, v_now, v_access_policy,
    CASE WHEN v_access_policy = 'open' THEN NULL ELSE p_passcode_hash END,
    CASE WHEN v_access_policy = 'open' THEN NULL ELSE p_owner_passcode END,
    CASE WHEN v_access_policy = 'open' THEN NULL ELSE p_passcode_fingerprint END,
    p_room_title, p_room_description, p_cover_photo,
    p_account_id, v_is_permanent, 'inactive', v_now, v_effective_expires_at, v_is_permanent,
    p_is_chat_disabled, p_room_kind, v_effective_capacity
  );

  -- 12. Update Materialized Usage Record
  UPDATE public.account_room_usage
  SET total_rooms = v_usage.total + 1,
      watch_rooms = v_usage.watch + CASE WHEN p_room_kind = 'watch' THEN 1 ELSE 0 END,
      permanent_rooms = v_usage.permanent + CASE WHEN p_room_kind = 'permanent' THEN 1 ELSE 0 END,
      updated_at = v_now
  WHERE account_id = p_account_id;

  -- 13. Audit Record & Lifecycle Event
  INSERT INTO public.room_quota_events(account_id, "roomId", room_kind, event_type, metadata)
  VALUES (p_account_id, p_room_id, p_room_kind, 'CREATED', jsonb_build_object('total_rooms', v_usage.total + 1, 'access_policy', v_access_policy));

  INSERT INTO public.room_lifecycle_events ("roomId", actor, event, "newStatus", "newExpiresAt", reason)
  VALUES (p_room_id, p_account_id::text, 'room.created', 'inactive', v_effective_expires_at, 'authorized room creation');

  RETURN jsonb_build_object(
    'roomId', p_room_id::text,
    'joiningId', v_assigned_joining_id,
    'roomKind', p_room_kind,
    'accessPolicy', v_access_policy,
    'totalRooms', v_usage.total + 1,
    'maxTotal', v_entitlement.max_total_rooms,
    'maxCapacity', v_effective_capacity,
    'maxParticipants', v_effective_capacity,
    'expiresAt', v_effective_expires_at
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
