# 06 — Database and Security

## 1. Admin Foundation Tables **[Live / Verified on `ymsgibplkzuxicwfhefw`]**

Created by `sql/migrations/20261231_admin_panel_foundation.sql` (applied & recorded in `supabase_migrations.schema_migrations`).

### `public.admin_members`
| Column | Type | Constraint / Purpose |
| --- | --- | --- |
| `user_id` | `uuid` | `PRIMARY KEY`, FK → `auth.users(id) ON DELETE CASCADE` |
| `role` | `text` | `NOT NULL CHECK IN ('super_admin','moderator','support','analyst')` |
| `granted_by` | `uuid` | Nullable FK → `auth.users(id) ON DELETE SET NULL` (partial index) |
| `granted_at` | `timestamptz` | `DEFAULT clock_timestamp()` |
| `revoked_at` | `timestamptz` | `NULL` = active; non-null = soft-revoked |
| `revoked_by` | `uuid` | Nullable FK → `auth.users(id) ON DELETE SET NULL` (partial index) |
| `notes` | `text` | `<= 500` chars |
| `updated_at` | `timestamptz` | `DEFAULT clock_timestamp()` |

- **Current live state:** `1` active row — `katamganesh61@gmail.com` (`0852a8ca-bb53-4870-abd6-d5f368259e4f`), role `super_admin`.
- **Grants:** RLS enabled; `anon`/`authenticated` = zero privileges; `service_role` = full access.

### `public.admin_audit_logs`
| Column | Type | Constraint / Purpose |
| --- | --- | --- |
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `actor_id` | `uuid` | Nullable FK → `auth.users(id) ON DELETE SET NULL` (partial index) |
| `actor_label` | `text` | `NOT NULL` (email or `bootstrap:sql-migration`) |
| `actor_role` | `text` | `NOT NULL` |
| `action` | `text` | `NOT NULL` (indexed with `created_at DESC`) |
| `target_type` | `text` | `NOT NULL` (indexed with `target_id, created_at DESC`) |
| `target_id` | `text` | Target entity ID |
| `before_state` | `jsonb` | Pre-mutation snapshot |
| `after_state` | `jsonb` | Post-mutation snapshot |
| `reason` | `text` | `<= 1000` chars |
| `ip_address` | `text` | Caller IP |
| `user_agent` | `text` | Caller UA |
| `created_at` | `timestamptz` | `DEFAULT clock_timestamp()` (indexed `DESC`) |

- **Immutability (double-enforced):**
  1. `REVOKE ALL ON TABLE public.admin_audit_logs FROM PUBLIC, anon, authenticated, service_role;` + `GRANT SELECT, INSERT TO service_role;` (`UPDATE`/`DELETE`/`TRUNCATE` all verified `false`).
  2. Trigger `trg_admin_audit_logs_immutable` (`BEFORE UPDATE OR DELETE`) calls `public.prevent_admin_audit_log_mutation()` (`SECURITY DEFINER`, `search_path = ''`, `EXECUTE` revoked from `anon`/`authenticated`), raising `ADMIN_AUDIT_LOGS_IMMUTABLE`.
- **Current live state:** `1` row (`admin.bootstrap_granted`).

## 2. Existing Tables Consumed by Admin Panel **[Live / Verified]**

All 26 `public` tables have RLS enabled:
- *Read/Moderate:* `profiles`, `rooms`, `room_admissions`, `room_bans`, `room_lifecycle_events`, `abuse_reports`, `feedback`.
- *Entitlements:* `subscription_plans`, `account_room_limits`, `account_room_usage`.
- *Comms & Email:* `announcements`, `notifications`, `email_outbox`, `email_delivery_suppressions`.
- *Read-only Ops:* `pg_cron` (`cron.job`), `room_quota_events`.

## 3. RBAC Permission Matrix (`server/utils/adminAuth.ts`)

| Permission | `super_admin` | `moderator` | `support` | `analyst` |
| --- | :---: | :---: | :---: | :---: |
| `overview:read` | ✓ | ✓ | ✓ | ✓ |
| `users:read` | ✓ | ✓ | ✓ | ✓ |
| `users:write` | ✓ | ✓ | — | — |
| `rooms:read` | ✓ | ✓ | ✓ | ✓ |
| `rooms:moderate` | ✓ | ✓ | — | — |
| `moderation:read` | ✓ | ✓ | ✓ | ✓ |
| `moderation:write` | ✓ | ✓ | ✓ | — |
| `subscriptions:read` | ✓ | — | ✓ | ✓ |
| `subscriptions:write` | ✓ | — | — | — |
| `announcements:read` | ✓ | ✓ | ✓ | ✓ |
| `announcements:write` | ✓ | — | — | — |
| `emails:read` | ✓ | — | ✓ | ✓ |
| `emails:write` | ✓ | — | ✓ | — |
| `system:read` | ✓ | — | — | ✓ |
| `audit:read` | ✓ | ✓ | — | ✓ |
| `access:manage` | ✓ | — | — | — |

## 4. Security Controls & Threat Mitigations

| Threat | Mitigation |
| --- | --- |
| Privilege escalation via JWT `user_metadata` | Ignored completely; role loaded strictly from active `public.admin_members` row |
| Stolen query-string token leakage | Bearer `Authorization` header only; query params & cookies rejected |
| CSRF on cross-origin mutations | `Origin` validated against `ADMIN_ORIGINS` + allowed origins (`403` on mismatch) |
| Last-admin lockout / self-sabotage | Self-suspension returns `400`; demoting/revoking last active `super_admin` returns `409` |
| Moderator suspending `super_admin` | Explicitly rejected with `403` |
| Audit trail tampering | Revoked `UPDATE`/`DELETE`/`TRUNCATE` from `service_role` + `BEFORE UPDATE OR DELETE` trigger |
| Secret exposure in browser | `admin/` holds zero service-role keys, DB URLs, or Redis creds; `admin/.env` gitignored |
| Search engine indexing / clickjacking | `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` |
| Direct PostgREST abuse | `admin_members`, `admin_audit_logs`, and `feedback` have RLS enabled with zero `anon`/`authenticated` policies |

## 5. Supabase Security & Performance Advisor Baseline

- **Security:** `0` errors; `3` intentional `INFO` `rls_enabled_no_policy` (`admin_members`, `admin_audit_logs`, `feedback`); `1` pre-existing `WARN` (`auth_leaked_password_protection` dashboard toggle).
- **Performance:** `0` errors, `0` warnings, `0` unindexed foreign keys (`55` `INFO` `unused_index` on low-row/new tables).

## 6. Planned Database Change (`app_auth` Schema) **[Planned / Proposed]**

When approved (`docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md`), auth tables (`users`, `identities`, `sessions`, `tokens`) will live in a dedicated, non-exposed schema `app_auth` (never `public`, never PostgREST-accessible), and the 4 FKs on `admin_members` / `admin_audit_logs` plus the 6 other public FKs will repoint from `auth.users(id)` to `app_auth.users(id)` preserving exact UUIDs and `ON DELETE` rules.
