# CoWatch Admin — Core User Workflows

Step-by-step specifications for all 12 core administrative workflows. Screen IDs match [screen-inventory.md](./screen-inventory.md).

## WF-01 — Administrator Authentication & Logout
- **Start:** Unauthenticated visit to any route → `AUTH-001` (`/login?next=...`).
- **Steps:** Enter email + password → submit → Auth provider returns JWT → `GET /api/admin/me` checks active `public.admin_members` row → loads principal & permitted nav → redirects to `?next` or `DASH-001`. Logout via `OVR-003` → `OVR-006` confirm → clears session → `/login`.
- **Permissions:** Public to login; active `admin_members` row required to enter shell.
- **API:** Supabase Auth (planned `POST /api/auth/login` `aud:"admin"`), `GET /api/admin/me`.
- **Success:** Enters shell with role-filtered top navigation.
- **Failure:** Invalid creds stay on `/login`; `403` routes to `AUTH-008`; network/config failure shows `AUTH-006`.

## WF-02 — Password Recovery *(Planned `app_auth`)*
- **Start:** `AUTH-001 → Forgot password`.
- **Steps:** `AUTH-002` submit email (anti-enumeration response) → ZeptoMail delivers single-use link → `AUTH-003` sets new password (revokes existing sessions) → redirects to `AUTH-001`.
- **Permissions:** Public / single-use reset token.
- **API:** Planned `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`.
- **Success:** Confirmation notice + redirects to `/login`.
- **Failure:** Expired/invalid token displays recovery error + link back to `AUTH-002`.

## WF-03 — User Search & Inspection
- **Start:** Top nav `Users` (`USER-001`) or `OVR-001` (`Ctrl+K`).
- **Steps:** Type query (`300ms` debounce) → `USER-002` updates URL `?q=...` → click row → opens `USER-003` drawer (`/users/:id`) → switch tabs (`USER-005` Rooms, `USER-006` Reports, `USER-007` Audit).
- **Permissions:** `users:read` (`moderation:read` / `audit:read` for respective tabs).
- **API:** `GET /api/admin/users`, `GET /api/admin/users/:id`, `GET /api/admin/audit-logs`.
- **Success:** Full context inspected without losing directory scroll/filters.
- **Failure:** `404` or `503` renders inline `ErrorState` with `Retry` inside drawer.

## WF-04 — User Restriction & Restoration
- **Start:** `USER-003` drawer.
- **Steps:** Choose `Restrict Room Access` (`OVR-009`) or `Suspend / Unsuspend` (`OVR-010`) → enter mandatory reason (`>=5` chars) → confirm → API updates state + appends `admin_audit_logs`.
- **Permissions:** `users:write` (`super_admin`, `moderator`).
- **API:** `PATCH /api/admin/users/:id/access`, `POST /api/admin/users/:id/suspension`.
- **Success:** Dialog closes, success toast shown, `USER-001` & `USER-003` refresh.
- **Failure:** `400` (self-suspension / missing reason) or `403` (moderator targeting `super_admin`) kept inline inside dialog.

## WF-05 — Room Inspection & Moderation
- **Start:** `ROOM-001` (`/rooms`) or `ROOM-002` (`?status=active`).
- **Steps:** Click row → `ROOM-005` drawer (`/rooms/:id`) → inspect `ROOM-006` roster, `ROOM-007` lifecycle history, `CONT-001` media summary → toggle chat (`OVR-011`, Tier 1) or force-end (`OVR-012`, Tier 2 mandatory reason).
- **Permissions:** `rooms:read` to inspect; `rooms:moderate` (`super_admin`, `moderator`) to mutate.
- **API:** `GET /api/admin/rooms`, `GET /api/admin/rooms/:id`, `PATCH /api/admin/rooms/:id/chat`, `POST /api/admin/rooms/:id/end`.
- **Success:** Live Socket.IO room disconnects (on end), DB persisted, audit row recorded, UI refreshes.
- **Failure:** Invalid UUID (`400`), missing room (`404`), or server error shown inline without closing modal.

## WF-06 — Report Review & Resolution
- **Start:** `Moderation → Abuse Reports` (`MOD-001`) or `OVR-002` alert.
- **Steps:** Filter `status=pending` (`MOD-002`) → open `MOD-003` drawer → follow cross-links to `USER-003` or `ROOM-005` if needed → set new status + resolution note (`OVR-013`) → submit. *(Parallel path for feedback: `MOD-004` with `409` optimistic-concurrency reload.)*
- **Permissions:** `moderation:read` to view; `moderation:write` to resolve/unban.
- **API:** `GET /api/admin/moderation/reports`, `PATCH /api/admin/moderation/reports/:id`, `GET/PATCH /api/admin/feedback*`, `GET/DELETE /api/admin/moderation/bans*`.
- **Success:** Report status updated, audit logged, queue refreshes.
- **Failure:** `409` conflict prompts refresh of latest row; validation errors remain inline.

## WF-07 — Subscription & Entitlement Management
- **Start:** `Subscriptions → Account Entitlements` (`SUB-002`) (after checking defaults on `SUB-001`).
- **Steps:** Search account → click `Edit` → `OVR-015` modal → choose plan (`free`/`premium`) and/or 5 quota overrides + mandatory reason → save. *(No billing/payments.)*
- **Permissions:** `subscriptions:read` to view; `subscriptions:write` (`super_admin`) to edit.
- **API:** `GET /api/admin/subscriptions/plans`, `GET /api/admin/subscriptions/accounts`, `PATCH /api/admin/subscriptions/accounts/:userId`.
- **Success:** Limits updated in `account_room_limits`, audit logged, table refreshes.
- **Failure:** Out-of-range numeric override or missing reason displays field-level error.

## WF-08 — Announcement Creation & Publication
- **Start:** `Operations → Announcements` (`NOTIF-001`) or `Broadcasts` (`NOTIF-004`).
- **Steps:** Open `OVR-016` → enter title, body, severity, active flag → save (or compose targeted/all-user in-app notification on `NOTIF-004` → `OVR-017` Tier 3 typed confirmation `BROADCAST`).
- **Permissions:** `announcements:read` to list; `announcements:write` (`super_admin`) to mutate/broadcast.
- **API:** `POST/PATCH/DELETE /api/admin/announcements`, `POST /api/admin/notifications/broadcast`.
- **Success:** Announcement persisted / notifications created, audit logged, list refreshed.
- **Failure:** Missing fields or typed-confirmation mismatch blocks submit cleanly.

## WF-09 — Email Failure Inspection & Recovery
- **Start:** `Operations → Email Outbox` (`EMAIL-001`) or `OVR-002`.
- **Steps:** Filter `status=failed` (`EMAIL-002`) → click row → `OVR-018` drawer inspects error & attempt count → click `Retry` → `EMAIL-004` Tier 1 confirm → requeues job. Check `EMAIL-005` if recipient appears suppressed.
- **Permissions:** `emails:read` to inspect; `emails:write` (`super_admin`, `support`) to retry/unsuppress.
- **API:** `GET /api/admin/emails/summary`, `GET /api/admin/emails/outbox`, `POST /api/admin/emails/outbox/:id/retry`, `GET/DELETE /api/admin/emails/suppressions`.
- **Success:** Job status resets for worker retry; audit row written; outbox refreshes.
- **Failure:** Already-sent/missing job returns `400`/`404` inline error.

## WF-10 — Platform Health Investigation
- **Start:** `Operations → System Health` (`SYS-001`) or `OVR-002` degraded alert.
- **Steps:** Inspect `SYS-002..005` cards (API, PostgreSQL + `pg_cron`, Redis core/edge/metrics, `email-service` `/healthz`, TURN) → refresh manually → cross-check `EMAIL-001` or `AUD-001` if anomaly detected.
- **Permissions:** `system:read` (`super_admin`, `analyst`).
- **API:** `GET /api/admin/system/health`, `GET /stats/redis`, `GET /timeSeries`.
- **Success:** Pinpoints exact degraded dependency with latency & safe diagnostics (no secrets).
- **Failure:** Individual service unreachable still renders remaining cards (`partial data` state).

## WF-11 — Audit Event Investigation
- **Start:** `Operations → Audit Logs` (`AUD-001`) or contextual link (`USER-007`, `ACC-007`).
- **Steps:** Filter by `action`, `targetType`, `actor`, or date range (`AUD-003`) → click event → `AUD-002` / `OVR-019` drawer compares `before_state` vs `after_state`, IP, UA, reason.
- **Permissions:** `audit:read` (`super_admin`, `moderator`, `analyst`).
- **API:** `GET /api/admin/audit-logs`.
- **Success:** Read-only forensic trace retrieved (zero edit/delete actions exist).
- **Failure:** `ErrorState` with `Retry` preserves active filter URL params.

## WF-12 — Administrator & Permission Management
- **Start:** `Access` (`ACC-001`).
- **Steps:** Click `Grant Admin` (`ACC-003` / `OVR-020`) → enter verified user UUID or email, role, notes → confirm. Or click `Edit / Revoke` (`ACC-004` / `OVR-020`) → change role or soft-revoke (`typed-confirm` when demoting/revoking a `super_admin`).
- **Permissions:** `access:manage` (`super_admin` only).
- **API:** `GET/POST /api/admin/access/members`, `PATCH/DELETE /api/admin/access/members/:userId`.
- **Success:** `public.admin_members` updated immediately, `admin_audit_logs` appended, directory refreshed.
- **Failure:** `409` blocks demoting/revoking the last active `super_admin`; `404` if user does not exist.
