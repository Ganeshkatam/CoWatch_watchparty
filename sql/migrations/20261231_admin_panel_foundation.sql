-- ============================================================================
-- Migration: 20261231_admin_panel_foundation.sql
-- Purpose:   Server-only RBAC table (public.admin_members) and immutable
--            audit log table (public.admin_audit_logs) for CoWatch Admin Panel.
-- Security:  RLS enabled, zero anon/authenticated grants, service_role/postgres
--            only. Immutability trigger rejects UPDATE/DELETE on audit logs.
-- Note:      Do NOT apply to production without explicit approval.
-- ============================================================================

-- 1. Authoritative Admin RBAC Membership Table
CREATE TABLE IF NOT EXISTS public.admin_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('super_admin', 'moderator', 'support', 'analyst')),
  granted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  notes text CHECK (notes IS NULL OR char_length(notes) <= 500),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_admin_members_role_active
  ON public.admin_members (role)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_admin_members_granted_by
  ON public.admin_members (granted_by)
  WHERE granted_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admin_members_revoked_by
  ON public.admin_members (revoked_by)
  WHERE revoked_by IS NOT NULL;

ALTER TABLE public.admin_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_members FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.admin_members TO service_role;

-- 2. Immutable Admin Audit Log Table
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_label text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  before_state jsonb,
  after_state jsonb,
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor_created
  ON public.admin_audit_logs (actor_id, created_at DESC)
  WHERE actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target
  ON public.admin_audit_logs (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action_created
  ON public.admin_audit_logs (action, created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_audit_logs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.admin_audit_logs TO service_role;

-- Immutability guard: block UPDATE and DELETE on admin_audit_logs
CREATE OR REPLACE FUNCTION public.prevent_admin_audit_log_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION 'ADMIN_AUDIT_LOGS_IMMUTABLE: % is not permitted on public.admin_audit_logs', TG_OP;
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_admin_audit_log_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_admin_audit_logs_immutable ON public.admin_audit_logs;
CREATE TRIGGER trg_admin_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_admin_audit_log_mutation();
