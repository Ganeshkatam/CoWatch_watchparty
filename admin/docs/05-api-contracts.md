# 05 — API Contracts

All endpoints below are verified directly against `server/routes/adminRouter.ts` and `server/routes/operatorRouter.ts`.

## 1. Common Authentication & Error Conventions

- **Authentication:** `Authorization: Bearer <Supabase JWT>` header only. Query parameters and cookies are **rejected**.
  - *[Planned `app_auth` change]:* `Authorization: Bearer <CoWatch HS256 JWT (aud: "admin")>` with `cw_admin_rt` `HttpOnly` refresh cookie.
- **Origin defense-in-depth:** Mutating methods (`POST`, `PUT`, `PATCH`, `DELETE`) carrying an `Origin` header must match configured allowed/admin origins (`config.ADMIN_ORIGINS` + allowed customer origins), otherwise `403`.
- **Standard error shape:** `{ "error": "<message>" }` with HTTP status:
  - `400` — validation failure (invalid UUID, missing reason, invalid enum/status, self-suspension)
  - `401` — missing or invalid Bearer token
  - `403` — unverified email, inactive/missing `admin_members` row, insufficient permission, disallowed `Origin`
  - `404` — target record not found
  - `409` — conflict (demoting/revoking last active `super_admin`, optimistic concurrency mismatch on feedback)
  - `503` — required backend dependency unavailable (e.g., PostgreSQL down)

## 2. Admin Router (`server/routes/adminRouter.ts`) **[Implemented — Pending Deploy]**

| Method | Path | Permission | Audit Action | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/admin/me` | *(any active admin)* | — | Returns `AdminPrincipal` (`userId`, `email`, `role`, `permissions`, `displayName`) |
| `GET` | `/api/admin/overview` | `overview:read` | — | Live DB + in-memory room counts & service indicators |
| `GET` | `/api/admin/users` | `users:read` | — | Paginated search (`search`, `page`, `pageSize`) |
| `GET` | `/api/admin/users/:id` | `users:read` | — | Full user detail (profile, quota, rooms, reports, audit snippet) |
| `PATCH` | `/api/admin/users/:id/access` | `users:write` | `user.rooms_disabled` / `user.rooms_enabled` | Requires `reason`; toggles room creation access |
| `POST` | `/api/admin/users/:id/suspension` | `users:write` | `user.suspended` / `user.unsuspended` | Blocks self (`400`) & moderator→`super_admin` (`403`) |
| `GET` | `/api/admin/rooms` | `rooms:read` | — | Paginated room list with live occupancy from `rooms` map |
| `GET` | `/api/admin/rooms/:id` | `rooms:read` | — | Room detail (roster, bans, lifecycle events, metadata) |
| `POST` | `/api/admin/rooms/:id/end` | `rooms:moderate` | `room.ended` | Ends live room, disconnects Socket.IO namespace, persists DB state |
| `PATCH` | `/api/admin/rooms/:id/chat` | `rooms:moderate` | `room.chat_toggled` | Enables/disables chat in room |
| `GET` | `/api/admin/moderation/reports` | `moderation:read` | — | Paginated `public.abuse_reports` queue |
| `PATCH` | `/api/admin/moderation/reports/:id` | `moderation:write` | `report.updated` | Update status + resolution note |
| `GET` | `/api/admin/moderation/bans` | `moderation:read` | — | Paginated `public.room_bans` list |
| `DELETE` | `/api/admin/moderation/bans/:id` | `moderation:write` | `ban.removed` | Revoke active room ban |
| `GET` | `/api/admin/subscriptions/plans` | `subscriptions:read` | — | Lists `public.subscription_plans` (`free`, `premium`) |
| `GET` | `/api/admin/subscriptions/accounts` | `subscriptions:read` | — | Lists `account_room_limits` + `account_room_usage` |
| `PATCH` | `/api/admin/subscriptions/accounts/:userId` | `subscriptions:write` | `subscription.updated` | Updates `plan_id` & optional 5 quota overrides |
| `GET` | `/api/admin/announcements` | `announcements:read` | — | Lists `public.announcements` |
| `POST` | `/api/admin/announcements` | `announcements:write` | `announcement.created` | Create platform announcement |
| `PATCH` | `/api/admin/announcements/:id` | `announcements:write` | `announcement.updated` | Update announcement fields/active state |
| `DELETE` | `/api/admin/announcements/:id` | `announcements:write` | `announcement.deleted` | Delete announcement |
| `POST` | `/api/admin/notifications/broadcast` | `announcements:write` | `notification.broadcast` | Create in-app notifications for all verified users or targeted UUIDs |
| `GET` | `/api/admin/emails/summary` | `emails:read` | — | Counts of `email_outbox` by status + suppressions |
| `GET` | `/api/admin/emails/outbox` | `emails:read` | — | Paginated `public.email_outbox` with status filter |
| `POST` | `/api/admin/emails/outbox/:id/retry` | `emails:write` | `email.retried` | Requeue failed/dead-letter email job |
| `GET` | `/api/admin/emails/suppressions` | `emails:read` | — | Paginated `public.email_delivery_suppressions` |
| `DELETE` | `/api/admin/emails/suppressions/:hash` | `emails:write` | `email.suppression_removed` | Remove email suppression hash |
| `GET` | `/api/admin/system/health` | `system:read` | — | API, PostgreSQL + `pg_cron`, Redis, `email-service` `/healthz`, TURN |
| `GET` | `/api/admin/audit-logs` | `audit:read` | — | Paginated, filtered read-only `public.admin_audit_logs` |
| `GET` | `/api/admin/access/members` | `access:manage` | — | Lists all `admin_members` (active & revoked) |
| `POST` | `/api/admin/access/members` | `access:manage` | `admin.member_granted` | Grant role by `userId` or `email` |
| `PATCH` | `/api/admin/access/members/:userId` | `access:manage` | `admin.member_updated` | Change role/notes; blocks last `super_admin` demotion (`409`) |
| `DELETE` | `/api/admin/access/members/:userId` | `access:manage` | `admin.member_revoked` | Soft-revoke (`revoked_at`); blocks last `super_admin` (`409`) |

*(Total: **33 endpoints** in `server/routes/adminRouter.ts`.)*

## 3. Reused Operator Router Endpoints (`server/routes/operatorRouter.ts`) **[Live / Verified]**

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/feedback` | Admin JWT / `admin_members` / `x-operator-key` | Paginated feedback list (`status`, `rating` filters) |
| `PATCH` | `/api/admin/feedback/:id/status` | Same | State-machine transition with optimistic concurrency (`409`) |
| `GET` | `/api/admin/feedback/metrics` | Same | Aggregated feedback metrics & breakdowns |
| `GET` | `/stats` | Same | Runtime server & room snapshot |
| `GET` | `/stats/redis` | Same | Redis info snapshot |
| `GET` | `/timeSeries` | Same | Redis time-series metrics (`403` when metrics Redis disconnected) |

## 4. Planned Contract Changes (`app_auth`) **[Planned / Proposed]**

No existing `/api/admin/*` path changes are required when moving off Supabase Auth:
- New auth endpoints (`POST /api/auth/login` with `audience: "admin"`, `POST /api/auth/refresh`, `POST /api/auth/logout`) will be added under `server/auth/router.ts`.
- `POST /api/admin/users/:id/suspension` will switch from Supabase `ban_duration` to setting `app_auth.users.disabled_at` and revoking all active `app_auth.sessions` rows inside one SQL transaction.
