# CoWatch Custom Auth Architecture & Migration Plan (`app_auth` Schema)

> **Status:** **Phase 1 migration SQL authored & verified** (disposable Postgres 18.6 + rolled-back live dry run on `ymsgibplkzuxicwfhefw`). **NOT applied to production yet.** Local commit `56f5e36a` (`scrypt` / HS256 JWT prototype) is **superseded** and will be replaced in place during Phases 2–3.

**Goal:** Move authentication across CoWatch (`server/`, `src/`, `admin/`) off Supabase Auth into a single, backend-owned authentication system backed by a non-exposed PostgreSQL schema (`app_auth`). Supabase remains strictly the PostgreSQL database (and Storage behind backend `service_role` signed URLs).

---

## 1. Approved Architecture Decisions

1. **Replace commit `56f5e36a` in place** — zero parallel JWT/`scrypt` authentication system.
2. **Password hashing:** **Argon2id** for all new password hashes; **`bcryptjs`** (`^3.0.3`, already installed in `server/package.json`) exclusively for one-time transparent upgrade of the 5 existing legacy hashes on login.
3. **Sessions:** **Opaque, server-managed PostgreSQL sessions** (`app_auth.user_sessions`), SHA-256 hash stored in DB only, delivered exclusively via host-only `HttpOnly; Secure; SameSite=Lax` cookies:
   - Customer cookie: `cw_sid`
   - Admin cookie: `cw_admin_sid`
   - No session tokens in URLs or `localStorage`.
   - Synchronizer/double-submit CSRF token (`csrf_token_hash`) + strict `Origin` allowlist on state-mutating endpoints.
   - Idle + absolute expiry, rotation on login / MFA completion / privilege change, instant DB revocation on logout / password reset / account suspension / admin deactivation.
4. **Mandatory Admin MFA:** WebAuthn Passkeys (`@simplewebauthn/server`) preferred, AES-256-GCM encrypted TOTP fallback (with `last_used_step` replay protection), and single-use SHA-256-hashed recovery codes. Email OTP is **never** treated as an independent MFA factor when email is also the recovery channel.
5. **Identity preservation:** Preserve all `13` user UUIDs and `17` linked identities (`5` email + `12` Google; `4` linked both). Only link Google sign-in to an already-verified email account.
6. **Admin RBAC separation:** Keep the existing **4 roles** in `public.admin_members` (`super_admin`, `moderator`, `support`, `analyst`) during auth cutover. Implement the 5-role RBAC migration (`platform_owner`, `super_admin`, `admin`, `moderator`, `read_only`) separately.
7. **Rate limiting:** Use Redis atomic operations as primary; fall back to existing atomic PostgreSQL `public.consume_durable_rate_limit()` (`INSERT ... ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE` token bucket) only after verifying operational isolation/concurrency; otherwise fail closed with HTTP `503` in production (remove silent `inMemoryStore` fallback in production).
8. **Storage & Email independence:**
   - Keep Supabase Storage (`app`, `avatars`, `room_covers`) independent of Supabase Auth behind backend `service_role` signed URLs (`server/routes/storageRouter.ts`).
   - Register auth email templates (`auth_verify_email`, `auth_reset_password`, `auth_security_alert`) in `email-service/src/templates.ts` under `transactional_security`, and satisfy `public.email_outbox.user_id NOT NULL` (or dispatch directly via `email-service` internal HTTPS endpoints mirroring `securityAlerts.ts`).

---

## 2. Phase 1 Schema (`sql/migrations/20270101_custom_auth_schema.sql`)

All tables live in non-exposed schema `app_auth` (`REVOKE ALL` from `PUBLIC`, `anon`, `authenticated` + `ALTER DEFAULT PRIVILEGES` + RLS enabled on all 8 tables):

| Object | Responsibility & Key Constraints |
| --- | --- |
| `app_auth.users` | Canonical identity (`id` UUID PK, `lower(email)` unique index, `email_verified_at`, `raw_user_meta_data`, `disabled_at`, `disabled_reason`, `last_sign_in_at`, timestamps) |
| `app_auth.user_credentials` | Password hashes separated from identity (`user_id` PK/FK, `password_algo IN ('argon2id','bcrypt_legacy')`, `params_version >= 1`) |
| `app_auth.identities` | Email & Google identities (`UNIQUE(provider, provider_user_id)`, indexed `user_id`) |
| `app_auth.user_sessions` | Opaque hashed sessions (`token_hash` UNIQUE, `csrf_token_hash`, `audience IN ('customer','admin')`, `mfa_pending`/`mfa_verified_at` consistency CHECK, `idle_expires_at <= abs_expires_at` CHECK, `replaced_by_id` partial FK index) |
| `app_auth.auth_challenges` | Single-use hashed tokens with purpose-specific CHECK constraints (`verify_email`/`reset_password`: `user_id` required, `pending_email`/`challenge_data` NULL; `change_email`: normalized `pending_email` required; `webauthn_register`: `user_id` + JSON object required; `webauthn_auth`: JSON object required; `expires_at > created_at`) |
| `app_auth.user_authenticators` | Strict WebAuthn vs. AES-256-GCM encrypted TOTP CHECK, unique `credential_id` partial index, single active TOTP per user partial unique index |
| `app_auth.recovery_codes` | One-time SHA-256-hashed recovery codes (`batch_id`, `code_hash` UNIQUE, `consumed_at`, partial active index) |
| `app_auth.auth_events` | Append-only security event history (`BEFORE UPDATE OR DELETE` trigger blocks mutation; nullable `user_id` with **no** FK so history survives account deletion) |

### Triggers & Functions (all `SECURITY DEFINER`, explicit `search_path`, explicit `REVOKE ALL ... FROM PUBLIC, anon, authenticated`)
- `app_auth.prevent_auth_events_mutation()` — blocks row-level `UPDATE`/`DELETE` and statement-level `TRUNCATE` on `app_auth.auth_events`. *(Scope note: triggers do not prevent privileged owner/superuser DDL such as `DROP TRIGGER` or `DISABLE TRIGGER`; that boundary is governed by database role separation.)*
- `app_auth.check_user_email_domain()` — mirrors live `public.check_user_email_domain()` (9 approved domains; normalizes `email`).
- `app_auth.touch_updated_at()` — maintains `updated_at` across `users`, `user_credentials`, `identities`, `user_authenticators`.
- `app_auth.handle_new_user()` — mirrors live `public.handle_new_user()` provisioning (`profiles`, `account_room_limits`, `account_room_usage`, `notification_preferences`) using **`ON CONFLICT DO NOTHING` everywhere** and an explicit `IF NOT EXISTS` guard around `public.provision_notification_preferences(NEW.id)` so existing customized rows are never modified or even passed to that function.
- **Schema-shape guard:** Post-DDL `DO` block validates all 8 tables and required columns exist so `CREATE TABLE IF NOT EXISTS` cannot silently accept an incompatible pre-existing `app_auth` schema.
- **Explicit reconciliation counters:** Backfill logs `source`, `excluded_no_email` / `excluded_no_user`, `inserted`, `skipped`, and `conflicts` (`RAISE EXCEPTION` on conflicting identity mappings).
- *Destructive cleanup and cron scheduling are intentionally excluded from Phase 1* (deferred to cutover).
- *PostgreSQL default-privilege note:* Per-schema `ALTER DEFAULT PRIVILEGES ... REVOKE ALL ON FUNCTIONS` cannot cancel PostgreSQL's built-in global `EXECUTE TO PUBLIC` default on newly created functions; every `app_auth` function therefore explicitly runs `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated;` and post-migration assertions verify `leaked_fn_grants = 0`.

### Additive Safety
- Does **not** touch `auth.users`, the 10 public FKs, the 11 `public` `auth.uid()` RLS policies, the 6 `storage.objects` `auth.uid()` RLS policies, `public.admin_members`, or `pg_cron` job `#1`.

---

## 3. Phase 1 Verification Evidence (2027-01-01)

### Disposable PostgreSQL 18.6 Cluster Test
- Verified rollback test (`CHECK_ROLLBACK: PASSED`), double-apply idempotency (`source=4, inserted=4, skipped=0` → `source=4, inserted=0, skipped=4`), partial-profile non-overwrite (`NULL display_name` untouched), zero cleanup functions, effective table default privileges, zero `PUBLIC`/`anon`/`authenticated` function EXECUTE grants, purpose-specific `auth_challenges` CHECKs, append-only `auth_events` under owner/anon/authenticated/runtime roles, and brand-new signup provisioning (**exit 0**).
- Caught two real PostgreSQL behaviors during testing: (1) per-schema `ALTER DEFAULT PRIVILEGES ... REVOKE ALL ON FUNCTIONS` does not override global `EXECUTE TO PUBLIC`, so explicit per-function `REVOKE` + assertions are mandatory; (2) `pg_default_acl` stores no row when revoking already-empty default table privileges.

### Live Database Rolled-Back Dry Run (`ymsgibplkzuxicwfhefw`)
- Execution role: `postgres` / `session_role`: `postgres`; double-apply inside `BEGIN; ... ROLLBACK;` with `ON_ERROR_STOP=1`:
  - Apply #1: `RECONCILE users: source=13, inserted=13, skipped=0`; `credentials: source=5, inserted=5, skipped=0`; `identities: source=17, inserted=17, skipped=0, conflicts=0`.
  - Apply #2: `RECONCILE users: source=13, inserted=0, skipped=13`; `credentials: source=5, inserted=0, skipped=5`; `identities: source=17, inserted=0, skipped=17, conflicts=0`.
  - Reconciliation query: `missing_users=0`, `email_ids_src=5/dst=5`, `google_ids_src=12/dst=12`, `conflicting_ids=0`.
  - Security audit: `anon_schema_usage=f`, `auth_schema_usage=f`, `tables_without_rls=0`, `leaked_table_grants=0`, `leaked_fn_grants=0`, `cleanup_fn_count=0`, `unindexed_fk_count=0`.
  - Public tables diff: `pre_tbl_count=26`, `post_tbl_count=26`, `pre_rls_count=26`, `post_rls_count=26`.
  - Row-by-row MD5 digests: `account_room_limits` (13, `byte_identical=t`), `account_room_usage` (13, `byte_identical=t`), `notification_preferences` (13, `byte_identical=t`), `profiles` (13, `byte_identical=t`).
  - `ALL LIVE DRY RUN ASSERTIONS PASSED`.
  - Post-rollback: `app_auth_exists_after_rollback=f`, `public_table_count_after_rollback=26`.

---

## 4. Remaining Implementation Sequence (Pending Phase 1 Approval)

1. **Apply Phase 1 migration live** (explicit user approval required; additive only — Supabase Auth remains active).
2. **Phase 2 — Dependencies, Rate Limits & Email Templates:** Install `argon2` and `@simplewebauthn/server` in `server/`; register `auth_verify_email`, `auth_reset_password`, `auth_security_alert` in `email-service/src/templates.ts`; harden `server/utils/rateLimit.ts` (atomic PostgreSQL `consume_durable_rate_limit` or HTTP `503` fail-closed in production).
3. **Phase 3 — Replace `56f5e36a` `server/auth/*` in place:** Argon2id + transparent bcryptjs upgrade + breached-password check, opaque `cw_sid`/`cw_admin_sid` sessions + CSRF, WebAuthn + encrypted TOTP + recovery codes + `auth_events`, `/api/auth/*` + `/api/admin/auth/*`, concurrency/security test suite.
4. **Phase 4 — Rewire Backend Consumers (`AUTH_ENGINE` flag):** `utils/supabase.ts`, `utils/adminAuth.ts`, `utils/operatorAuth.ts`, `routes/adminRouter.ts` (11 `auth.users` queries + suspension), `routes/authAccountRouter.ts`, `routes/feedbackRouter.ts`, `notifications/notificationSocketNamespace.ts` (cookie handshake + instant session revocation).
5. **Phase 5 — Migrate `admin/` Frontend:** Opaque cookie auth (`credentials: "include"`), mandatory MFA enrollment/verification (passkey, TOTP, real recovery codes), remove `@supabase/supabase-js`.
6. **Phase 6 — Migrate Customer `src/` Frontend:** Opaque cookie auth, `BroadcastChannel` tab sync, remove `localStorage` tokens.
7. **Phase 7 — Final FK/Cron/RLS Cutover:** Separate forward + rollback migration repointing the 10 public FKs and `pg_cron` job `#1`, dropping obsolete `auth.uid()` policies only after verifying zero direct PostgREST/Storage client dependencies, syncing `sql/schema.sql`, then disabling Supabase Auth.
8. **Separate Follow-Up:** 5-role RBAC migration on `public.admin_members`.

---

## 5. Unresolved Risks & Prerequisites
- `server/.env` needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `AUTH_TOTP_ENCRYPTION_KEY` (32-byte key for AES-256-GCM), and `AUTH_RP_ID` / `AUTH_RP_ORIGINS` (for WebAuthn) before Phase 3 cutover.
- `email-service` does not yet contain `auth_verify_email`, `auth_reset_password`, or `auth_security_alert` templates.
- `server/utils/rateLimit.ts` still has an `inMemoryStore` fallback until Phase 2.
- Local commit `56f5e36a` still contains the superseded `scrypt`/JWT files in `server/auth/` (untouched during Phase 1 per execution boundaries; will be replaced in place in Phase 3).
