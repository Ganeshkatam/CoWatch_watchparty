# Custom Auth Migration Plan (Move Off Supabase Auth → `app_auth` Schema)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move authentication across CoWatch (`server/`, `src/`, `admin/`) off Supabase Auth into a dedicated, non-exposed PostgreSQL schema (`app_auth`) managed by the existing Express 5 backend, keeping Supabase strictly as the PostgreSQL database (and optionally Storage behind backend `service_role` signed URLs).

**Architecture:** All identity state moves into four server-only tables in schema `app_auth` (`users`, `identities`, `sessions`, `tokens`), completely invisible to Supabase PostgREST. Express issues short-lived HS256 JWT access tokens (`aud: "customer" | "admin"`) paired with rotating opaque SHA-256-hashed refresh tokens stored in `app_auth.sessions` (enabling instant revocation without the 15s cache delay). Google OAuth 2.0 (Authorization Code + PKCE) runs directly against Google in Express, email verification/reset flows reuse the existing ZeptoMail `email-service`, and all 13 existing users preserve their exact UUIDs (`0852a8ca-bb53-4870-abd6-d5f368259e4f` `super_admin` included).

**Tech Stack:** Node.js 24 (`node:crypto` `scrypt`, `timingSafeEqual`, `createHmac`, `randomBytes`), Express 5, PostgreSQL 17.12 (`pg`), Redis (`ioredis` rate limits), React 18 / Vite 7 (`src/` and isolated `admin/`), existing `email-service` (ZeptoMail).

**Spec:** User direction in conversation (2027-01-01): move out of Supabase Auth, use Supabase strictly as DB, store auth tables in non-exposed `app_auth` schema rather than `public`.

## Global Constraints

- **Database isolation:** All new auth tables live in schema `app_auth` (not `public`, not Supabase's reserved `auth`). `REVOKE ALL ON SCHEMA app_auth FROM PUBLIC, anon, authenticated;` and no PostgREST exposure.
- **Zero data loss / UUID preservation:** All 13 existing `auth.users` rows (5 email/password, 12 Google OAuth, 4 linked both) preserve exact `id` UUIDs so `profiles`, `rooms`, `room_admissions`, `room_invitations`, `notifications`, and `public.admin_members` remain intact.
- **Strict frontend isolation:** `admin/` continues to share zero code, hooks, components, or dependencies with root `src/`.
- **Audience isolation:** Customer sessions (`aud: "customer"`) and admin sessions (`aud: "admin"`) use separate token audiences and refresh cookie names (`cw_rt` vs `cw_admin_rt`). Admin endpoints still require active `public.admin_members` RBAC (`revoked_at IS NULL`).
- **Existing email infra only:** Verification, password reset, and duplicate-signup alerts reuse the existing `email-service` (ZeptoMail). No new email or auth SaaS vendor.
- **Production safety:** Do not apply any SQL migration to live DB `ymsgibplkzuxicwfhefw` or push commits without explicit user approval. Validate every migration via rolled-back `psql` dry run first. Never touch unrelated Supabase projects.
- **Repo rules:** Never delete existing repository files unless explicitly instructed; repurpose/stub deprecated Supabase wrappers or document them. Never use `window.alert/confirm/prompt`. Use `gsap` for any new UI animations.
- **Pending user policy inputs (locked at start of execution):**
  1. Legacy 5 bcrypt hashes: default to **one-time transparent upgrade** (`bcryptjs` verifies legacy `$2a$/$2b$` hash once on login and re-hashes to `scrypt`), or switch to **no bcrypt dep + forced password reset email** if preferred.
  2. Supabase Storage (`app` 5 MiB, `avatars` 1 MiB, `room_covers` 1 MiB): default to **keep behind backend `service_role` signed URLs** (zero asset migration; clients never hold Supabase JWTs).
  3. Google OAuth credentials: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` must be provisioned in `server/.env` before cutting over the 12 Google users.

## Review Focus

1. **Refresh token reuse / theft:** Replaying an already-rotated refresh token must revoke the entire session `family_id` and return `401` (pinned in Task 2 test `test_refresh_replay_revokes_family`).
2. **Audience confusion:** A valid `aud: "customer"` access token or refresh cookie must be rejected with `401`/`403` on `/api/admin/*` and `/api/auth/admin/refresh`, and vice versa (pinned in Task 2 + Task 5 tests).
3. **Linked account collision (4 existing users have both email & Google):** Signing in with Google using an email that already exists as a verified email account must link/resolve cleanly to the existing `app_auth.users.id` (never duplicate or hijack unverified emails) (pinned in Task 3 test `test_google_links_only_verified_email`).
4. **Instant logout / suspension revocation:** Disabling a user (`disabled_at IS NOT NULL`) or revoking a session must immediately reject protected requests and Socket.IO handshakes — zero 15s stale-cache acceptance (pinned in Task 2 + Task 4 tests).
5. **Email verification & DB policy parity:** Unverified email accounts must remain blocked from protected actions (`EMAIL_NOT_VERIFIED`), approved email-domain policy (`trg_check_user_email_domain`) and automatic profile creation (`handle_new_user`) must still run atomically on signup, and `delete_unconfirmed_users()` must target `app_auth.users` (pinned in Task 1 + Task 3 tests).

---

## Live Baseline (Verified on `ymsgibplkzuxicwfhefw`, 2027-01-01)

| Category | Observed State |
| --- | --- |
| Existing users (`auth.users`) | `13` total, `13` confirmed, `5` with password, `12` with Google identity (`4` linked both) |
| Public FKs to `auth.users` | `5` tables, `10` FKs: `profiles(id)`, `abuse_reports(reporter_user_id, resolved_by, target_user_id)`, `admin_audit_logs(actor_id)`, `admin_members(user_id, granted_by, revoked_by)`, `feedback(reviewer_id, user_id)` |
| Public RLS policies using `auth.uid()` | `11` policies (across `account_room_limits`, `account_room_usage`, `notification_preferences`, `notifications`, `profiles`, `room_admissions`, `room_invitations`, `rooms`) |
| Storage buckets & policies | `app` (5 MiB), `avatars` (1 MiB), `room_covers` (1 MiB); `6` `storage.objects` policies using `auth.uid()` |
| Triggers on `auth.users` | `on_auth_user_created` → `handle_new_user()`, `trg_check_user_email_domain` → `check_user_email_domain()` |
| Functions / cron referencing `auth.users` | `public.delete_unconfirmed_users()` via `pg_cron` job `#1` (`0 * * * *`) |

## File Structure

### New files (strictly bounded, one responsibility each)
- `sql/migrations/20270101_custom_auth_schema.sql` — Creates `app_auth` schema, tables, indexes, triggers, `app_auth.delete_unconfirmed_users()`, and dry-run-safe backfill helper (Phase 1, additive only — zero changes to existing `auth.users` or FKs).
- `sql/migrations/20270101_custom_auth_cutover_fks.sql` — Repoints the 10 public FKs to `app_auth.users(id)`, updates `pg_cron` job `#1`, and drops obsolete `auth.uid()` public RLS policies (Phase 4, run only after Phase 2–3 verified).
- `sql/migrations/20270101_custom_auth_cutover_fks_down.sql` — Executable rollback SQL restoring the 10 FKs back to `auth.users(id)` and original `pg_cron` command.
- `server/auth/crypto.ts` — Pure password hashing (`scrypt` + optional one-time legacy bcrypt verify), opaque token generation/SHA-256 hashing, HS256 JWT sign/verify with `aud` + `exp` + `iss` checks, constant-time compare.
- `server/auth/repository.ts` — Parameterized `pg` queries against `app_auth.users`, `identities`, `sessions`, `tokens` (zero dynamic SQL identifiers).
- `server/auth/service.ts` — Signup, email verify, login, session create/rotate/revoke (with reuse detection), password forgot/reset/change, Google OAuth PKCE code exchange & ID-token verification, account disable/delete.
- `server/auth/router.ts` — Express routes `/api/auth/v2/*` (or `/api/auth/*` preserving existing `/validate-email` and `/duplicate-signup-alert`), cookie helpers (`cw_rt`, `cw_admin_rt`), CSRF Origin checks, rate limiting.
- `server/auth/auth.test.ts` — Comprehensive unit/integration tests covering crypto, JWT audiences, reuse detection, Google linking, unverified blocks, and instant revocation.
- `src/utils/authClient.ts` — Browser fetch-based auth client for `src/` (access token in memory, silent refresh via `HttpOnly` cookie, zero Supabase dependency).
- `admin/src/lib/auth.ts` — Standalone fetch-based auth client for `admin/` (completely separate from `src/`, uses `aud: "admin"` + `cw_admin_rt`).

### Modified files
- `server/config.ts` — Add `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER`, `AUTH_ACCESS_TTL_SEC` (`900`), `AUTH_REFRESH_TTL_SEC` (`2592000`), `AUTH_COOKIE_DOMAIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `AUTH_ENGINE` (`"supabase" | "custom"` feature flag for zero-downtime switchover).
- `server/utils/supabase.ts` — Delegate `validateToken`, `validateUserToken`, `getUserByEmail`, `getUser`, `getUserEmail`, `deleteUser` to `server/auth/` when `AUTH_ENGINE === "custom"`; keep `supabaseAdmin.storage` only for Storage signed URLs.
- `server/utils/adminAuth.ts` — Verify `aud: "admin"` JWT + active `app_auth.users` (`disabled_at IS NULL`, `email_verified_at IS NOT NULL`) + `public.admin_members` RBAC.
- `server/utils/operatorAuth.ts` — Verify custom `aud: "admin"` token alongside existing `STATS_KEY` and `public.admin_members`.
- `server/routes/adminRouter.ts` — Replace the 11 `auth.users` SQL queries and `sb.auth.admin.updateUserById(ban_duration)` call with `app_auth.users` + `disabled_at` + immediate `app_auth.sessions` revocation.
- `server/routes/authAccountRouter.ts` — Use custom auth session verification for `POST /api/account/delete` and `app_auth.users` lookup for duplicate-signup alerts.
- `server/routes/accountTeardownRouter.ts` — Delete `app_auth.users` row (cascading `sessions`, `identities`, `tokens`, `profiles`) as final teardown step after room/storage cleanup.
- `server/routes/feedbackRouter.ts` — Replace `supabaseAdmin.auth.getUser` with central `validateUserToken`.
- `server/notifications/notificationSocketNamespace.ts` — Replace `supabaseAdmin.auth.getUser` with central `validateUserToken`.
- `server/server.ts` — Mount `createAuthRouter()` and configure CORS `credentials: true` strictly for configured customer/admin origins.
- `src/utils/supabaseClient.ts`, `src/context/AuthContext.tsx`, `src/index.tsx`, `src/utils/utils.ts`, `src/config.ts` — Switch customer app to `src/utils/authClient.ts` (keep `supabaseClient.ts` as non-breaking shim/re-export or deprecate cleanly per no-delete rule).
- `admin/src/lib/supabase.ts`, `admin/src/context/AuthContext.tsx`, `admin/src/lib/api.ts`, `admin/src/pages/LoginPage.tsx` — Switch admin app to `admin/src/lib/auth.ts` (`@supabase/supabase-js` removed from `admin/package.json`).
- `sql/schema.sql` — Synchronize canonical schema with `app_auth` and updated FKs after Phase 4.

---

### Task 1: Non-Exposed `app_auth` Schema & Additive User Backfill (Phase 1)

**Files:**
- Create: `sql/migrations/20270101_custom_auth_schema.sql`
- Verify via: rolled-back `psql` dry run against `ymsgibplkzuxicwfhefw`

**Interfaces:**
- Produces PostgreSQL objects:
  - Schema `app_auth` (revoked from `PUBLIC`, `anon`, `authenticated`)
  - `app_auth.users(id uuid PK, email text UNIQUE lower-index, email_verified_at timestamptz, password_hash text, password_algo text CHECK IN ('scrypt','bcrypt_legacy'), raw_user_meta_data jsonb DEFAULT '{}', disabled_at timestamptz, disabled_reason text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz)`
  - `app_auth.identities(id uuid PK, user_id uuid FK→app_auth.users ON DELETE CASCADE, provider text CHECK IN ('email','google'), provider_user_id text, provider_email text, created_at timestamptz, UNIQUE(provider, provider_user_id))`
  - `app_auth.sessions(id uuid PK, user_id uuid FK→app_auth.users ON DELETE CASCADE, family_id uuid NOT NULL, audience text CHECK IN ('customer','admin'), refresh_token_hash text UNIQUE NOT NULL, replaced_by_id uuid FK→app_auth.sessions ON DELETE SET NULL, user_agent text, ip_address text, expires_at timestamptz NOT NULL, revoked_at timestamptz, last_used_at timestamptz, created_at timestamptz)`
  - `app_auth.tokens(id uuid PK, user_id uuid FK→app_auth.users ON DELETE CASCADE, purpose text CHECK IN ('verify_email','reset_password','change_email'), token_hash text UNIQUE NOT NULL, pending_email text, expires_at timestamptz NOT NULL, consumed_at timestamptz, created_at timestamptz)`
  - `app_auth.delete_unconfirmed_users()` (deletes unconfirmed rows older than 24h in batches)
  - Triggers replicating `trg_check_user_email_domain` and `on_auth_user_created` (`handle_new_user`) onto `app_auth.users`
  - Idempotent `INSERT ... SELECT ... ON CONFLICT DO NOTHING` backfill copying the 13 `auth.users` + 17 `auth.identities` rows preserving exact UUIDs (and bcrypt hashes if Policy #1 chooses transparent upgrade; otherwise `password_hash = NULL`).

- [ ] **Step 1:** Capture exact live definitions of `public.handle_new_user()`, `public.check_user_email_domain()`, and `public.delete_unconfirmed_users()` using `supabase_mcp` `execute_sql` (`pg_get_functiondef`).
- [ ] **Step 2:** Write `sql/migrations/20270101_custom_auth_schema.sql` with `CREATE SCHEMA IF NOT EXISTS app_auth`, `REVOKE ALL ON SCHEMA app_auth FROM PUBLIC, anon, authenticated;`, all 4 tables, partial indexes on nullable FKs, lookup indexes on `lower(email)` / `family_id` / `expires_at`, ported triggers, and idempotent backfill.
- [ ] **Step 3:** Run rolled-back `psql` dry run confirming: `anon`/`authenticated` have zero schema/table usage, `13` users copied with matching UUIDs, `email` and `google` identities match source counts (`5` + `12`), `0` unindexed FKs in `app_auth`, `handle_new_user` trigger creates a profile on test insert, unapproved domain rejected by `trg_check_user_email_domain`, and `post_rollback_schema_exists = false`.
- [ ] **Step 4:** Present dry-run output to user and wait for explicit production approval before applying Phase 1 (additive only — existing Supabase Auth remains 100% live).

---

### Task 2: Crypto, JWT, Session Rotation & Auth Repository

**Files:**
- Create: `server/auth/crypto.ts`
- Create: `server/auth/repository.ts`
- Create: `server/auth/auth.test.ts`
- Modify: `server/config.ts`

**Interfaces:**
- Produces in `server/auth/crypto.ts`:
  - `hashPassword(plain: string): Promise<string>` (Node `scrypt`, `N=16384, r=8, p=1, keyLen=64`, encoded `scrypt$16384$8$1$<saltB64>$<hashB64>`)
  - `verifyPassword(plain: string, storedHash: string, algo: "scrypt" | "bcrypt_legacy"): Promise<{ valid: boolean; needsRehash: boolean }>`
  - `generateOpaqueToken(bytes?: number): string` (base64url, default 32 bytes)
  - `sha256Hex(value: string): string`
  - `signAccessToken(payload: { sub: string; email: string; aud: "customer" | "admin"; sid: string; emailVerified: boolean }, secret: string, ttlSec: number): string`
  - `verifyAccessToken(token: string, expectedAud: "customer" | "admin", secret: string): VerifiedAccessPayload | null`
- Produces in `server/auth/repository.ts`:
  - `createAuthRepository(pool: Pool)` returning typed CRUD for `users`, `identities`, `sessions`, `tokens`.

- [ ] **Step 1:** Write failing unit tests in `server/auth/auth.test.ts`:
  - `test_scrypt_hash_and_constant_time_verify`
  - `test_jwt_sign_verify_and_expiry`
  - `test_jwt_audience_mismatch_rejected` (`customer` token fails `expectedAud: "admin"` and vice versa)
  - `test_jwt_tampered_signature_rejected`
  - `test_refresh_token_hash_only_stored`
- [ ] **Step 2:** Run `npx tsx server/auth/auth.test.ts` — verify FAIL (modules missing).
- [ ] **Step 3:** Add env defaults in `server/config.ts` (`AUTH_ENGINE: "supabase"`, `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER: "cowatch"`, `AUTH_ACCESS_TTL_SEC: 900`, `AUTH_REFRESH_TTL_SEC: 2592000`, `AUTH_COOKIE_DOMAIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`). Implement `server/auth/crypto.ts` and `server/auth/repository.ts`.
- [ ] **Step 4:** Run `npx tsx server/auth/auth.test.ts` — verify PASS.
- [ ] **Step 5:** Commit locally (no push).

---

### Task 3: Auth Service & Express Auth Router (Email, Password, Google OAuth PKCE)

**Files:**
- Create: `server/auth/service.ts`
- Create: `server/auth/router.ts`
- Modify: `server/server.ts`
- Modify: `server/auth/auth.test.ts`

**Interfaces:**
- Consumes: `server/auth/crypto.ts`, `server/auth/repository.ts`, `server/utils/emailDomain.ts`, `server/utils/rateLimit.ts`, `server/notifications/emailServiceGateway.ts`
- Produces HTTP endpoints on `createAuthRouter(deps)`:
  - `POST /api/auth/signup` (enforces approved email domain + age policy + rate limit; creates `app_auth.users` + `email` identity + sends verification link via `email-service`; anti-enumeration response for duplicate email + fires duplicate-signup alert)
  - `POST /api/auth/verify-email` (consumes hashed single-use token, sets `email_verified_at`)
  - `POST /api/auth/resend-verification` (rate limited, anti-enumeration)
  - `POST /api/auth/login` (supports `audience: "customer" | "admin"`; rejects `disabled_at != null` and unverified emails; transparent `bcrypt_legacy → scrypt` upgrade on success; sets `HttpOnly; Secure; SameSite=Lax` refresh cookie `cw_rt` or `cw_admin_rt` + returns `{ accessToken, expiresIn, user }`)
  - `POST /api/auth/refresh` (validates refresh cookie/body matching audience, rotates row inside transaction, revokes whole `family_id` on replay)
  - `POST /api/auth/logout` (revokes current session + clears cookie)
  - `POST /api/auth/logout-all` (revokes all sessions for verified user)
  - `POST /api/auth/forgot-password` / `POST /api/auth/reset-password` (revokes all sessions after reset)
  - `POST /api/auth/change-password` (requires current password + valid session, revokes sibling sessions)
  - `GET /api/auth/google/start` & `GET /api/auth/google/callback` (Authorization Code + PKCE + CSRF `state` cookie, verifies ID token against Google JWKS/tokeninfo, links only verified matching emails)
  - Preserves existing `POST /api/auth/validate-email` and `POST /api/auth/duplicate-signup-alert`.

- [ ] **Step 1:** Add failing tests to `server/auth/auth.test.ts`:
  - `test_signup_blocks_unapproved_domain_and_sends_verification`
  - `test_unverified_login_returns_EMAIL_NOT_VERIFIED`
  - `test_refresh_replay_revokes_family`
  - `test_google_links_only_verified_email`
  - `test_reset_password_revokes_existing_sessions`
  - `test_admin_login_rejects_customer_refresh_cookie`
- [ ] **Step 2:** Run `npx tsx server/auth/auth.test.ts` — verify FAIL.
- [ ] **Step 3:** Implement `server/auth/service.ts` and `server/auth/router.ts`, wire email templates (`verify_email`, `reset_password`) using existing `email-service` gateway, and mount router in `server/server.ts` with `credentials: true` CORS strictly for allowed customer & admin origins.
- [ ] **Step 4:** Run `npx tsx server/auth/auth.test.ts`, `npm run typecheckServer`, `npm run test:config` — verify PASS.
- [ ] **Step 5:** Commit locally (no push).

---

### Task 4: Rewire Backend Auth Consumers & Admin Suspension

**Files:**
- Modify: `server/utils/supabase.ts`
- Modify: `server/utils/adminAuth.ts`
- Modify: `server/utils/operatorAuth.ts`
- Modify: `server/routes/adminRouter.ts`
- Modify: `server/routes/authAccountRouter.ts`
- Modify: `server/routes/accountTeardownRouter.ts`
- Modify: `server/routes/feedbackRouter.ts`
- Modify: `server/notifications/notificationSocketNamespace.ts`

**Interfaces:**
- Consumes: `verifyAccessToken`, `createAuthRepository`
- Preserves existing exports (`validateToken`, `validateUserToken`, `getUserByEmail`, `getUser`, `getUserEmail`, `deleteUser`) so room/socket/storage callers require minimal changes.

- [ ] **Step 1:** Add feature-flag switch `AUTH_ENGINE === "custom"` in `server/utils/supabase.ts` (checks live `sessions.revoked_at IS NULL` and `users.disabled_at IS NULL` on every token validation — instant revocation, zero 15s stale cache). Retain `supabaseAdmin.storage` strictly for `storageRouter.ts` signed URLs.
- [ ] **Step 2:** Update `server/utils/adminAuth.ts` and `server/utils/operatorAuth.ts` to verify `aud: "admin"` tokens against `app_auth.users` + `public.admin_members`.
- [ ] **Step 3:** Update `server/routes/adminRouter.ts`: swap all 11 `auth.users` queries to `app_auth.users` and replace `updateUserById({ ban_duration })` with `UPDATE app_auth.users SET disabled_at = ..., disabled_reason = ...` + `revokeAllSessionsForUser(id)` inside a single transaction.
- [ ] **Step 4:** Update `authAccountRouter.ts`, `accountTeardownRouter.ts`, `feedbackRouter.ts`, and `notificationSocketNamespace.ts` to use the unified verifier and delete `app_auth.users` last in account teardown.
- [ ] **Step 5:** Run `npx tsx server/auth/auth.test.ts`, `npx tsx server/routes/adminRouter.test.ts`, `npm run test:operator-router`, `npm run test:url-security`, `npm run test:auth-matrix`, `npm run test:storage-router`, `npm run typecheckServer`. Verify all PASS.
- [ ] **Step 6:** Commit locally (no push).

---

### Task 5: Migrate Isolated `admin/` Frontend Off `@supabase/supabase-js`

**Files:**
- Create: `admin/src/lib/auth.ts`
- Modify: `admin/src/lib/supabase.ts` (convert to thin re-export / deprecation shim or remove imports)
- Modify: `admin/src/context/AuthContext.tsx`
- Modify: `admin/src/lib/api.ts`
- Modify: `admin/src/pages/LoginPage.tsx`
- Modify: `admin/package.json` (remove `@supabase/supabase-js`)
- Modify: `admin/.env.example` (remove `VITE_SUPABASE_*`, keep `VITE_API_URL`)

- [ ] **Step 1:** Implement `admin/src/lib/auth.ts` using `fetch(..., { credentials: "include" })` against `/api/auth/login` (`audience: "admin"`), `/api/auth/refresh`, `/api/auth/logout`, keeping the short-lived access token in memory only (never `localStorage`).
- [ ] **Step 2:** Wire `admin/src/context/AuthContext.tsx`, `admin/src/lib/api.ts` (auto-refresh once on `401` before redirecting to login), and `admin/src/pages/LoginPage.tsx`.
- [ ] **Step 3:** Remove `@supabase/supabase-js` from `admin/package.json`, run `npm --prefix admin install`, `npm --prefix admin audit --audit-level=moderate` (`0` vulnerabilities), `npm --prefix admin run build`.
- [ ] **Step 4:** Verify `adminRouter.test.ts` static isolation scan still passes (0 customer imports, 0 Supabase refs in `admin/src/`).
- [ ] **Step 5:** Commit locally (no push).

---

### Task 6: Migrate Customer Frontend (`src/`) Off Supabase Auth

**Files:**
- Create: `src/utils/authClient.ts`
- Modify: `src/utils/supabaseClient.ts` (re-export shim implementing `getAccessToken`, `safeGetSession`, etc., zero `createClient` calls)
- Modify: `src/context/AuthContext.tsx`
- Modify: `src/index.tsx`
- Modify: `src/utils/utils.ts`
- Modify: `src/config.ts`
- Modify: `package.json` (only after verifying zero remaining `src/` imports of `@supabase/supabase-js`; keep server dep if `supabaseAdmin.storage` stays active)

- [ ] **Step 1:** Implement `src/utils/authClient.ts` with in-memory access token, `HttpOnly` refresh (`cw_rt`), login, signup, verify-email, forgot/reset password, Google OAuth redirect (`/api/auth/google/start`), and logout across tabs (`BroadcastChannel`).
- [ ] **Step 2:** Replace Supabase Auth calls in `src/context/AuthContext.tsx`, `src/index.tsx`, `src/utils/utils.ts`, and `src/config.ts`. Preserve every existing loading/unverified/error UX flow using custom Mantine modals/notifications (no native dialogs).
- [ ] **Step 3:** Run `npm run typecheck` (or `tsc --noEmit`), `npm run build`, and existing frontend auth/resilience tests (`src/utils/sessionResilience.test.ts`, `src/utils/zeroClientDatabase.test.ts`, `src/utils/hostDelegation.test.ts`).
- [ ] **Step 4:** Commit locally (no push).

---

### Task 7: Cutover Migration (Repoint Public FKs & `pg_cron`, Drop Legacy `auth.uid()` Policies)

**Files:**
- Create: `sql/migrations/20270101_custom_auth_cutover_fks.sql`
- Create: `sql/migrations/20270101_custom_auth_cutover_fks_down.sql`
- Modify: `sql/schema.sql`

- [ ] **Step 1:** Write `20270101_custom_auth_cutover_fks.sql` dropping and recreating all 10 FKs on `profiles`, `abuse_reports`, `admin_audit_logs`, `admin_members`, `feedback` to reference `app_auth.users(id)` (preserving exact `ON DELETE` rules: `CASCADE`/`SET NULL`), updating `pg_cron` job `#1` to call `app_auth.delete_unconfirmed_users()`, and dropping the 11 obsolete `auth.uid()` public RLS policies (keeping RLS **enabled** on every table — fail-closed default deny for `anon`/`authenticated`).
- [ ] **Step 2:** Write executable `20270101_custom_auth_cutover_fks_down.sql` restoring every FK and cron command verbatim from pre-cutover snapshot.
- [ ] **Step 3:** Run rolled-back `psql` dry run on `ymsgibplkzuxicwfhefw` verifying: all 10 FKs point to `app_auth.users(id)`, `0` unindexed FKs, `0` remaining `public` RLS policies referencing `auth.uid()`, all `24+` public tables still have `relrowsecurity = true`, and `admin_members` still holds `0852a8ca-bb53-4870-abd6-d5f368259e4f` (`super_admin`).
- [ ] **Step 4:** Present live cutover execution packet & rollback script to user. Apply **only** after explicit production authorization and after `AUTH_ENGINE=custom` is verified in staging/production smoke tests (signup, verify email, login, Google OAuth, password reset, admin login, account delete, avatar/cover upload).
- [ ] **Step 5:** Sync `sql/schema.sql` and commit locally.

---

## Verification Matrix (Required Before Declaring Cutover Complete)

- **Automated:** `auth.test.ts`, `adminRouter.test.ts`, `test:operator-router`, `test:url-security`, `test:auth-matrix`, `test:storage-router`, `test:config`, `typecheckServer`, root `tsc` + `vite build`, `admin/` `audit` + `tsc` + `vite build`.
- **Live DB (dry run + post-cutover):** Schema `app_auth` invisible to `anon`/`authenticated`; `13` user UUIDs & identities preserved; `admin_members` intact; `0` unindexed FKs; `supabase_mcp` `get_advisors` (`security` + `performance`) `0` errors.
- **Manual smoke tests (test account):** Email signup → ZeptoMail verify link → login → refresh → logout; Google OAuth login (confirm existing account UUID reused); forgot/reset password; admin panel login with `katamganesh61@gmail.com` (`aud: "admin"`); customer JWT rejected on `/api/admin/*`; avatar/room-cover signed upload still works; delete test account cascades cleanly.

## Self-Review Checklist
- [x] Dedicated non-exposed `app_auth` schema (zero `public` auth tables).
- [x] Every live `auth.users` FK (10 across 5 public tables), trigger (2), cron job (1), and RLS policy (11) accounted for.
- [x] Admin vs customer frontend isolation and audience separation enforced.
- [x] Every Review Focus edge case mapped to an explicit test.
- [x] Zero live DB mutations, pushes, or file deletions authorized prematurely.
