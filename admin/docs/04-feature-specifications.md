# 04 — Feature Specifications (10 Domains)

Every domain clearly distinguishes **Existing / Implemented**, **Required Changes / Gaps**, and **Proposed Enhancements**.

## 1. Overview (`/`, `overview:read`)
- **Implemented [Pending Deploy]:** Real-time counts from PostgreSQL and in-memory `rooms` map: total/verified/new users, total/active/permanent rooms, live participant count, open abuse reports, pending feedback, email outbox status counts, suppressions, active admins, and quick service health indicators.
- **Required for release:** Configure `ADMIN_ORIGINS` and verify against live traffic.
- **Proposed:** Time-series trend chart (reusing Redis `GET /timeSeries` once live metrics volume warrants it) and actionable alert strip when `email_outbox` has failed jobs or Redis is degraded.

## 2. User Management (`/users`, `users:read` / `users:write`)
- **Implemented [Pending Deploy]:**
  - Search by email/username/display name/UUID, paginated table, email verification status, room quota usage, `rooms_disabled` flag, suspension state.
  - Toggle room-creation access (`PATCH /api/admin/users/:id/access`) with mandatory reason and audit log.
  - Suspend / unsuspend account (`POST /api/admin/users/:id/suspension`) with self-suspension block (`400`) and moderator-cannot-suspend-`super_admin` guard (`403`).
  - Backend detail endpoint `GET /api/admin/users/:id` already implemented.
- **Gap / Proposed:** Wire a `UserDetailModal` in `UsersPage.tsx` displaying profile, owned rooms, admissions, reports, and recent audit events from `GET /api/admin/users/:id`.
- **Planned change (`app_auth`):** Replace Supabase `updateUserById(ban_duration)` with `app_auth.users.disabled_at` + immediate `app_auth.sessions` revocation.

## 3. Room Management (`/rooms`, `rooms:read` / `rooms:moderate`)
- **Implemented [Pending Deploy]:**
  - Filter rooms by status (`active`/`inactive`/`ended`), type (`watch`/`permanent`), or search string.
  - Display owner, UUID, public room identifier, live occupancy (from in-memory `rooms` map), chat lock state, expiry.
  - Force-end active room (`POST /api/admin/rooms/:id/end`) with live Socket.IO disconnect/namespace teardown, DB transition, and audit log.
  - Toggle room chat enabled/disabled (`PATCH /api/admin/rooms/:id/chat`).
  - Backend detail endpoint `GET /api/admin/rooms/:id` already implemented.
- **Gap / Proposed:** Wire a `RoomDetailModal` in `RoomsPage.tsx` showing live roster, active bans, recent lifecycle events, and metadata from `GET /api/admin/rooms/:id`.

## 4. Moderation (`/moderation`, `moderation:read` / `moderation:write`)
- **Implemented [Pending Deploy]:**
  - **Abuse reports tab:** Filter by status, resolve/dismiss with mandatory resolution note (`PATCH /api/admin/moderation/reports/:id`).
  - **Feedback triage tab:** Reuses existing `GET /api/admin/feedback`, `GET /api/admin/feedback/metrics`, and `PATCH /api/admin/feedback/:id/status` (with optimistic concurrency `409` handling).
  - **Room bans tab:** View active room bans and revoke/unban (`DELETE /api/admin/moderation/bans/:id`).
- **Proposed:** Cross-link reported user/room IDs directly into User/Room detail drawers; export filtered moderation summary.

## 5. Subscriptions (`/subscriptions`, `subscriptions:read` / `subscriptions:write`)
- **Scope constraint:** Entitlements and quotas only — **no billing, checkout, invoices, or Stripe/Razorpay**.
- **Implemented [Pending Deploy]:**
  - View `public.subscription_plans` (`free` & `premium` live limits: total rooms, watch rooms, permanent rooms, participant capacity, duration hours).
  - Search/list `public.account_room_limits` joined with `account_room_usage`.
  - Backend `PATCH /api/admin/subscriptions/accounts/:userId` supports updating `plan_id` and all 5 quota overrides (`max_total_rooms`, `max_watch_rooms`, `max_permanent_rooms`, `max_participant_capacity`, `max_room_duration_hours`) with audit logging.
- **Gap / Proposed:** Expose all 5 individual override fields cleanly in the `SubscriptionsPage.tsx` edit modal (currently plan-focused) with reset-to-plan-default option.

## 6. Notifications (`/notifications`, `announcements:read` / `announcements:write`)
- **Implemented [Pending Deploy]:**
  - Full CRUD for `public.announcements` (`GET`/`POST`/`PATCH`/`DELETE /api/admin/announcements`).
  - Broadcast in-app notifications (`POST /api/admin/notifications/broadcast`) to all verified users or targeted user UUIDs, writing audit record.
- **Proposed:** Preview rendered announcement banner before publishing; confirm recipient count before "all users" broadcast inside custom modal.

## 7. Email Operations (`/emails`, `emails:read` / `emails:write`)
- **Implemented [Pending Deploy]:**
  - Outbox summary counts by status (`GET /api/admin/emails/summary`).
  - Paginated `public.email_outbox` inspection (`GET /api/admin/emails/outbox`) with status filter.
  - Retry failed/dead-letter outbox job (`POST /api/admin/emails/outbox/:id/retry`).
  - View & remove `public.email_delivery_suppressions` entries (`GET`/`DELETE /api/admin/emails/suppressions`).
- **Constraint:** Bounce webhook tracking is intentionally disabled (`ZEPTOMAIL_WEBHOOK_SECRET` unset); webhook status must not be shown as active/failing falsely.
- **Proposed:** Template preview link / diagnostic status for `email-service` sender configuration.

## 8. System Operations (`/system`, `system:read`)
- **Implemented [Pending Deploy]:**
  - Live health check (`GET /api/admin/system/health`) reporting Express API uptime/memory, PostgreSQL ping/latency + active `pg_cron` jobs, Redis core/edge/metrics connection state, standalone `email-service` `/healthz` reachability/config status, and TURN configuration (`relay` vs `STUN-only`).
- **Proposed:** Manual refresh interval toggle and explicit degraded-email-service warning when `/healthz` reports `configured: false`.

## 9. Audit Logs (`/audit-logs`, `audit:read`)
- **Implemented [Pending Deploy]:**
  - Paginated, filterable view of immutable `public.admin_audit_logs` (filter by action, target type, actor, date range).
  - Read-only UI — zero edit or delete controls anywhere in UI or API.
- **Proposed:** Expandable row drawer showing formatted JSON diff of `before_state` vs `after_state`.

## 10. Admin Access Control (`/access`, `access:manage`)
- **Implemented [Pending Deploy]:**
  - `super_admin`-only list, grant (by user UUID or email), role update, and revoke for `public.admin_members`.
  - Server enforces: cannot demote or revoke the **last active `super_admin`** (`409`); cannot revoke self if last.
  - Every grant/update/revoke appends to `public.admin_audit_logs`.
- **Proposed:** Show effective permission matrix readout beside each role selector so `super_admin` sees exact grants before saving.
