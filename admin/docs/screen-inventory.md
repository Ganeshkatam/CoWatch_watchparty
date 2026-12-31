# CoWatch Admin — Complete Screen, Overlay & State Inventory

Authoritative catalogue of every screen, tab, drawer, dialog, dropdown, overlay, and reusable state across all 14 modules (**A–N**). Grounded strictly in verified source code (`server/routes/adminRouter.ts`, `server/routes/operatorRouter.ts`, `server/routes/mediaProxyRouter.ts`, `server/routes/mediaMetadataRouter.ts`) and live PostgreSQL 17.12 (`ymsgibplkzuxicwfhefw`).

## Status & Priority Legend

- **Backend status:** `LIVE` (exists in `server/` + DB) · `PARTIAL` (DB/read exists, mutation or dedicated route missing) · `PROPOSED` (needs new API/DB) · `OUT OF SCOPE` (intentionally excluded / unsupported by platform)
- **Classification:** `Full Page` · `Nested Page` · `Tab` · `Drawer` · `Dialog` · `Dropdown` · `Overlay` · `Reusable State`
- **Priority:** `P0` (launch-critical) · `P1` (core ops completeness) · `P2` (nice-to-have / future)

## Summary Totals

| Metric | Count |
| --- | --- |
| Modules covered (A–N) | **14** (12 active, 1 minimal/linked, 1 fixed-RBAC) |
| Active screen / nested / tab entries | **54** |
| Overlays (dialogs, drawers, dropdowns, global overlays) | **20** |
| Explicitly out-of-scope / unsupported items documented | **9** |
| Core documented workflows (`user-workflows.md`) | **12** |

---

## 1. Screen & Page Inventory by Module

### Module A — Authentication & Account Access (`AUTH`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AUTH-001` | Administrator Login | Full Page | `/login` | Public | Supabase Auth (`signInWithPassword`) → planned `POST /api/auth/login` (`aud:"admin"`) | `LIVE` | `P0` |
| `AUTH-002` | Forgot Password | Full Page | `/forgot-password` | Public | Planned `POST /api/auth/forgot-password` (`app_auth` + ZeptoMail) | `PROPOSED` | `P1` |
| `AUTH-003` | Password Reset | Full Page | `/reset-password?token=...` | Public (token) | Planned `POST /api/auth/reset-password` | `PROPOSED` | `P1` |
| `AUTH-004` | Email Verification Notice | Full Page | `/verify-email` | Auth (unverified) | `GET /api/admin/me` returns `403`; planned `POST /api/auth/verify-email` | `PARTIAL` | `P1` |
| `AUTH-005` | Two-Factor Authentication | Full Page | `/verify-2fa` | Pre-auth | Not implemented in Supabase config or `app_auth` Phase 1 | `OUT OF SCOPE` | `P2` |
| `AUTH-006` | Authentication Recovery | Reusable State | Inline on `/login` | Public | Handles network errors, misconfigured env, provider outage | `LIVE` | `P0` |
| `AUTH-007` | Session Expired | Reusable State | Redirect `/login?reason=expired&next=...` | Public | `401` from `/api/admin/*` | `LIVE` | `P0` |
| `AUTH-008` | Access Denied (`403`) | Full Page | `/access-denied` | Auth (non-admin/revoked) | `GET /api/admin/me` → `403` | `LIVE` | `P0` |
| `AUTH-009` | Logout Confirmation | Dialog | `AdminProfileMenu → Sign Out` | Any admin | `signOut()` → planned `POST /api/auth/logout` | `LIVE` | `P0` |

### Module B — Platform Dashboard (`DASH`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `DASH-001` | Main Dashboard (Overview) | Full Page | `/` | `overview:read` | `GET /api/admin/overview` | `LIVE` | `P0` |
| `DASH-002` | Platform Activity Feed | Reusable Section | Embedded on `/` | `overview:read` + `audit:read` | `GET /api/admin/audit-logs?limit=10` | `LIVE` | `P1` |
| `DASH-003` | User Activity Summary | Reusable Section | Embedded on `/` | `overview:read` | `GET /api/admin/overview` (total, verified, new users) | `LIVE` | `P0` |
| `DASH-004` | Room Activity Summary | Reusable Section | Embedded on `/` | `overview:read` | `GET /api/admin/overview` (active, permanent, live occupancy) | `LIVE` | `P0` |
| `DASH-005` | Platform Alerts Strip | Reusable Section | Top of `/` + `NotificationMenu` | `overview:read` | Derived from failed outbox, open reports, degraded health | `LIVE` | `P0` |
| `DASH-006` | Service Health Summary | Reusable Section | Embedded on `/` | `system:read` | `GET /api/admin/system/health` | `LIVE` | `P0` |

### Module C — User Management (`USER`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `USER-001` | User Directory | Full Page | `/users` | `users:read` | `GET /api/admin/users` | `LIVE` | `P0` |
| `USER-002` | User Search Results | Reusable State | `/users?q=...` | `users:read` | `GET /api/admin/users?search=...` (URL-synced, no separate page) | `LIVE` | `P0` |
| `USER-003` | User Details | Drawer | `/users/:id` | `users:read` | `GET /api/admin/users/:id` | `LIVE` | `P0` |
| `USER-004` | User Activity | Tab (in drawer) | `/users/:id?tab=activity` | `users:read` | `GET /api/admin/users/:id` (timestamps, status) | `PARTIAL` | `P1` |
| `USER-005` | User's Rooms | Tab (in drawer) | `/users/:id?tab=rooms` | `users:read` | `GET /api/admin/users/:id` (owned rooms) | `LIVE` | `P1` |
| `USER-006` | User Reports | Tab (in drawer) | `/users/:id?tab=reports` | `moderation:read` | `GET /api/admin/moderation/reports?targetUserId=...` | `PARTIAL` | `P1` |
| `USER-007` | User Audit History | Tab (in drawer) | `/users/:id?tab=audit` | `audit:read` | `GET /api/admin/audit-logs?targetType=user&targetId=:id` | `LIVE` | `P1` |
| `USER-008` | Account Restriction (Room Access) | Dialog (Tier 2) | `USER-001` / `USER-003` | `users:write` | `PATCH /api/admin/users/:id/access` | `LIVE` | `P0` |
| `USER-009` | Account Suspension / Ban | Dialog (Tier 2) | `USER-001` / `USER-003` | `users:write` | `POST /api/admin/users/:id/suspension` | `LIVE` | `P0` |
| `USER-010` | User Session Management | Tab (in drawer) | `/users/:id?tab=sessions` | `users:write` | Needs `app_auth.sessions` (revoke user sessions) | `PROPOSED` | `P2` |
| `USER-011` | Direct User Notification | Dialog (Tier 1) | `USER-003 → Notify User` | `announcements:write` | `POST /api/admin/notifications/broadcast` (`targetUserIds: [id]`) | `LIVE` | `P1` |

### Module D — Watch Room Management (`ROOM`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ROOM-001` | Room Directory | Full Page | `/rooms` | `rooms:read` | `GET /api/admin/rooms` | `LIVE` | `P0` |
| `ROOM-002` | Active Rooms View | Reusable Filter | `/rooms?status=active` | `rooms:read` | `GET /api/admin/rooms?status=active` | `LIVE` | `P0` |
| `ROOM-003` | Ended Rooms View | Reusable Filter | `/rooms?status=ended` | `rooms:read` | `GET /api/admin/rooms?status=ended` | `LIVE` | `P1` |
| `ROOM-004` | Reported Rooms View | Contextual Filter | `/rooms?reported=true` or `MOD-002` | `rooms:read` + `moderation:read` | Cross-link from `public.abuse_reports.target_room_id` | `PARTIAL` | `P1` |
| `ROOM-005` | Room Details | Drawer | `/rooms/:id` | `rooms:read` | `GET /api/admin/rooms/:id` | `LIVE` | `P0` |
| `ROOM-006` | Room Participants | Tab (in drawer) | `/rooms/:id?tab=participants` | `rooms:read` | `GET /api/admin/rooms/:id` (live in-memory roster + admissions) | `LIVE` | `P0` |
| `ROOM-007` | Room Activity History | Tab (in drawer) | `/rooms/:id?tab=history` | `rooms:read` | `public.room_lifecycle_events` via `GET /api/admin/rooms/:id` | `LIVE` | `P1` |
| `ROOM-008` | Room Chat Moderation Toggle | Dialog (Tier 1) | `ROOM-001` / `ROOM-005` | `rooms:moderate` | `PATCH /api/admin/rooms/:id/chat` | `LIVE` | `P0` |
| `ROOM-009` | Room Termination Confirmation | Dialog (Tier 2) | `ROOM-001` / `ROOM-005` | `rooms:moderate` | `POST /api/admin/rooms/:id/end` | `LIVE` | `P0` |
| `ROOM-010` | Participant Removal Confirmation | Dialog (Tier 2) | `ROOM-006 → Remove` | `rooms:moderate` | Missing admin-level kick endpoint (only room host kick exists today) | `PROPOSED` | `P2` |

### Module E — Content & Links (`CONT`) — Inspected Reality

> **Inspection result:** CoWatch has **no CMS, media library, or external-link registry table**. Media consists solely of per-room `rooms.mediaPath`, `rooms.coverPhoto` (Supabase Storage `room_covers`), `rooms.data` JSONB playlists, local P2P session metadata (`room_media_sessions`), and outbound proxy/metadata endpoints (`GET /proxy/*splat`, `GET /youtube`, `GET /youtubePlaylist/:playlistId`, `GET /metadata`).

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `CONT-001` | Room Media & Link Summary | Section (in `ROOM-005`) | `/rooms/:id` | `rooms:read` | `rooms.mediaPath`, `rooms.coverPhoto`, `room_media_sessions` | `PARTIAL` | `P1` |
| `CONT-002` | Content / Media Library CMS | — | — | — | Does not exist in CoWatch | `OUT OF SCOPE` | — |
| `CONT-003` | External Link Registry | — | — | — | Does not exist in CoWatch | `OUT OF SCOPE` | — |
| `CONT-004` | Reported Room Content | Covered by `MOD-001..005` | `/moderation/reports` | `moderation:read` | `public.abuse_reports` | `LIVE` | `P0` |
| `CONT-005` | Link / Proxy Diagnostics | Section (in `SYS-007`) | `/system` | `system:read` | Needs safe diagnostic probe for `mediaProxyRouter` / SSRF validator | `PROPOSED` | `P2` |

### Module F — Moderation (`MOD`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `MOD-001` | Abuse Reports (Pending / All) | Full Page | `/moderation/reports` | `moderation:read` | `GET /api/admin/moderation/reports` | `LIVE` | `P0` |
| `MOD-002` | Under Review / Resolved Filters | Reusable Filter | `/moderation/reports?status=...` | `moderation:read` | Status filter query param (`pending`, `investigating`, `resolved`, `dismissed`) | `LIVE` | `P0` |
| `MOD-003` | Report Details & Evidence | Drawer | `/moderation/reports/:id` | `moderation:read` | Row detail (`category`, `reason`, `context`, target links) | `LIVE` | `P0` |
| `MOD-004` | Feedback Triage | Full Page | `/moderation/feedback` | `moderation:read` | `GET /api/admin/feedback`, `GET /api/admin/feedback/metrics`, `PATCH /api/admin/feedback/:id/status` | `LIVE` | `P0` |
| `MOD-005` | Room Bans | Full Page | `/moderation/bans` | `moderation:read` | `GET /api/admin/moderation/bans` | `LIVE` | `P1` |
| `MOD-006` | Moderation Action / Resolution | Dialog (Tier 1/2) | `MOD-003` / `MOD-005` | `moderation:write` | `PATCH /api/admin/moderation/reports/:id` / `DELETE /api/admin/moderation/bans/:id` | `LIVE` | `P0` |
| `MOD-007` | User Moderation History | Covered by `USER-006` / `USER-007` | `/users/:id?tab=reports` | `moderation:read` | Reuses existing drawer tabs | `LIVE` | `P1` |
| `MOD-008` | Room Moderation History | Covered by `ROOM-007` | `/rooms/:id?tab=history` | `rooms:read` | Reuses `room_lifecycle_events` | `LIVE` | `P1` |

### Module G — Reports & Analytics (`ANL`)

> Only metrics backed by real PostgreSQL/Redis sources are included. No fabricated charts.

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ANL-001` | Analytics Overview | Full Page | `/analytics` | `overview:read` + `system:read` | Reuses `GET /api/admin/overview`, `GET /timeSeries`, `GET /api/admin/feedback/metrics` | `PARTIAL` | `P2` |
| `ANL-002` | User Growth / Verification Stats | Section (in `ANL-001` / `DASH-001`) | `/analytics?view=users` | `overview:read` | `GET /api/admin/overview` (aggregated time buckets need new endpoint) | `PARTIAL` | `P2` |
| `ANL-003` | Room & Occupancy Time Series | Section (in `ANL-001`) | `/analytics?view=rooms` | `system:read` | `GET /timeSeries` (requires metrics Redis connected) | `PARTIAL` | `P2` |
| `ANL-004` | Engagement / Retention Analytics | — | — | — | No event-tracking warehouse exists | `OUT OF SCOPE` | — |
| `ANL-005` | Report / CSV Export | Dialog | `ANL-001` / `AUD-001` | `audit:read` / `system:read` | No server export endpoint yet | `PROPOSED` | `P2` |

### Module H — Subscriptions & Entitlements (`SUB`)

> **Billing constraint:** CoWatch has **no payment processor** (no Stripe/Razorpay, invoices, or refunds). This module covers **plans, quotas, and overrides only**.

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `SUB-001` | Subscriptions & Plans | Full Page | `/subscriptions` | `subscriptions:read` | `GET /api/admin/subscriptions/plans` (`free`, `premium`) | `LIVE` | `P0` |
| `SUB-002` | Account Entitlements | Full Page | `/subscriptions/accounts` | `subscriptions:read` | `GET /api/admin/subscriptions/accounts` | `LIVE` | `P0` |
| `SUB-003` | Create / Edit Plan | Dialog | `SUB-001` | `subscriptions:write` | Missing API (plans currently DB-seeded) | `PROPOSED` | `P2` |
| `SUB-004` | Edit Account Entitlements / Overrides | Dialog (Tier 2) | `SUB-002 → Edit` | `subscriptions:write` | `PATCH /api/admin/subscriptions/accounts/:userId` (plan + 5 overrides) | `LIVE` | `P0` |
| `SUB-005` | Billing / Invoices / Refunds | — | — | — | Explicitly out of scope (no payment integration) | `OUT OF SCOPE` | — |

### Module I — Notifications & Announcements (`NOTIF`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `NOTIF-001` | Announcements Directory | Full Page | `/announcements` | `announcements:read` | `GET /api/admin/announcements` | `LIVE` | `P0` |
| `NOTIF-002` | Create / Edit Announcement | Dialog | `NOTIF-001` | `announcements:write` | `POST /api/admin/announcements`, `PATCH /api/admin/announcements/:id` | `LIVE` | `P0` |
| `NOTIF-003` | Delete Announcement Confirmation | Dialog (Tier 1) | `NOTIF-001` | `announcements:write` | `DELETE /api/admin/announcements/:id` | `LIVE` | `P0` |
| `NOTIF-004` | Notification Broadcast Composer | Full Page | `/broadcasts` | `announcements:write` | `POST /api/admin/notifications/broadcast` (all verified or target UUIDs) | `LIVE` | `P1` |
| `NOTIF-005` | Broadcast Confirmation | Dialog (Tier 3 for all-user) | `NOTIF-004 → Send` | `announcements:write` | Mandatory reason + typed confirmation when targeting all users | `LIVE` | `P1` |
| `NOTIF-006` | Broadcast Delivery History | Section (in `NOTIF-004`) | `/broadcasts` | `audit:read` | Derived from `audit-logs?action=notification.broadcast` | `PARTIAL` | `P2` |

### Module J — Email Operations (`EMAIL`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `EMAIL-001` | Email Outbox & Summary | Full Page | `/emails/outbox` | `emails:read` | `GET /api/admin/emails/summary`, `GET /api/admin/emails/outbox` | `LIVE` | `P0` |
| `EMAIL-002` | Failed Jobs Filter | Reusable Filter | `/emails/outbox?status=failed` | `emails:read` | Status filter on outbox endpoint | `LIVE` | `P0` |
| `EMAIL-003` | Email Job Details | Drawer | `EMAIL-001` row click | `emails:read` | Job metadata, error text, retry count (no raw secrets/tokens) | `LIVE` | `P1` |
| `EMAIL-004` | Retry Email Confirmation | Dialog (Tier 1) | `EMAIL-001` / `EMAIL-003` | `emails:write` | `POST /api/admin/emails/outbox/:id/retry` | `LIVE` | `P0` |
| `EMAIL-005` | Email Suppressions | Full Page | `/emails/suppressions` | `emails:read` | `GET /api/admin/emails/suppressions`, `DELETE /api/admin/emails/suppressions/:hash` | `LIVE` | `P1` |
| `EMAIL-006` | Bounce Webhook Processing | — | — | — | Explicitly disabled by owner (`ZEPTOMAIL_WEBHOOK_SECRET` unset) | `OUT OF SCOPE` | — |

### Module K — Platform Health & System Operations (`SYS`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `SYS-001` | System Health Overview | Full Page | `/system` | `system:read` | `GET /api/admin/system/health` | `LIVE` | `P0` |
| `SYS-002` | API Health Card | Reusable Section | `/system` | `system:read` | Uptime, memory, Node runtime | `LIVE` | `P0` |
| `SYS-003` | Database & `pg_cron` Card | Reusable Section | `/system` | `system:read` | PG ping latency + active cron jobs (`#1`, `#3`, `#4`) | `LIVE` | `P0` |
| `SYS-004` | Redis Health Card | Reusable Section | `/system` | `system:read` | Core / edge / metrics connections + `GET /stats/redis` | `LIVE` | `P0` |
| `SYS-005` | Email Service Worker Card | Reusable Section | `/system` | `system:read` | Standalone `email-service` `/healthz` (`configured` flag) | `LIVE` | `P0` |
| `SYS-006` | Service Metrics View | Section (in `SYS-001`) | `/system` | `system:read` | `GET /stats`, `GET /timeSeries` (no secrets exposed) | `LIVE` | `P1` |
| `SYS-007` | Operational Log Stream | Full Page | `/system/logs` | `system:read` | No server log-streaming endpoint exists (hosting provider owns logs) | `OUT OF SCOPE` | — |

### Module L — Audit Logs (`AUD`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `AUD-001` | Audit Event Directory | Full Page | `/audit-logs` | `audit:read` | `GET /api/admin/audit-logs` (read-only immutable) | `LIVE` | `P0` |
| `AUD-002` | Audit Event Details & JSON Diff | Drawer | `/audit-logs/:id` | `audit:read` | Shows actor, target, reason, IP, UA, `before_state` vs `after_state` | `LIVE` | `P0` |
| `AUD-003` | Audit Filters (Action/Target/Actor/Date) | Toolbar | `AUD-001` | `audit:read` | URL-synced query params + `DateRangePicker` | `LIVE` | `P0` |
| `AUD-004` | Audit Export (CSV/JSON) | Dialog | `AUD-001 → Export` | `audit:read` | Missing server export endpoint | `PROPOSED` | `P2` |

### Module M — Access Control (`ACC`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ACC-001` | Administrator Directory | Full Page | `/access` | `access:manage` | `GET /api/admin/access/members` | `LIVE` | `P0` |
| `ACC-002` | Role Permission Matrix | Section (in `ACC-001`) | `/access` | `access:manage` | Mirrors fixed `ROLE_PERMISSIONS` (`super_admin`, `moderator`, `support`, `analyst`) | `LIVE` | `P1` |
| `ACC-003` | Grant Administrator | Dialog (Tier 2) | `ACC-001 → Grant` | `access:manage` | `POST /api/admin/access/members` (existing user UUID or email) | `LIVE` | `P0` |
| `ACC-004` | Edit Role / Revoke Admin | Dialog (Tier 2/3) | `ACC-001` row action | `access:manage` | `PATCH` / `DELETE /api/admin/access/members/:userId` (last `super_admin` `409`) | `LIVE` | `P0` |
| `ACC-005` | Custom Role CRUD | — | — | — | Fixed 4-role CHECK constraint in DB | `OUT OF SCOPE` | — |
| `ACC-006` | Admin Invitations (unregistered email) | — | — | — | Not supported (must already be a verified CoWatch user) | `OUT OF SCOPE` | — |
| `ACC-007` | Permission Change History | Contextual Link | `ACC-001 → View History` | `audit:read` | Links to `/audit-logs?targetType=admin_member` | `LIVE` | `P1` |

### Module N — Administrator Profile & Settings (`PROF`)

| ID | Name | Class | Route / Trigger | Permission | Backend Dependency | Status | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `PROF-001` | Account Settings (Profile + Role + Appearance) | Full Page | `/account` | Any admin | `GET /api/admin/me` + `ThemeContext` (`Light`/`Dark`/`System`) | `PARTIAL` | `P0` |
| `PROF-002` | Edit Profile / Display Name | Section (in `PROF-001`) | `/account` | Any admin | Needs self-service profile PATCH or uses customer profile | `PROPOSED` | `P2` |
| `PROF-003` | Password Management | Section (in `PROF-001`) | `/account` | Any admin | Needs `POST /api/auth/change-password` (`app_auth`) | `PROPOSED` | `P1` |
| `PROF-004` | Two-Factor Settings | Section (in `PROF-001`) | `/account` | Any admin | Reserved slot until MFA is implemented | `OUT OF SCOPE` | `P2` |
| `PROF-005` | Active Admin Sessions | Section (in `PROF-001`) | `/account` | Any admin | Needs `app_auth.sessions` | `PROPOSED` | `P2` |
| `PROF-006` | Admin Notification Preferences | — | — | — | Not implemented separately from customer prefs | `PROPOSED` | `P2` |

---

## 2. Overlay, Dialog, Drawer & Dropdown Inventory

| ID | Overlay | Type | Trigger | Required Inputs | Permission | On Success | On Failure |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `OVR-001` | Global Search (`Ctrl+K`) | Overlay | Top bar search / `Ctrl+K` | Query string | Any admin | Navigates to match & closes | Inline empty/error message |
| `OVR-002` | Notification Alerts Popover | Dropdown | Top bar bell | None | Any admin | Links to `/system` or `/moderation/reports` | Inline fallback status |
| `OVR-003` | Admin Profile & Theme Menu | Dropdown | Top bar avatar | Theme / action | Any admin | Applies theme immediately / navigates / opens logout | Inline error |
| `OVR-004` | Primary Nav Group Dropdowns | Dropdown | Top bar (`Moderation`, `Subscriptions`, `Operations`) | Click / arrow key | Role-filtered | Navigates & closes | — |
| `OVR-005` | Mobile Navigation Sheet | Drawer | `<768px` menu button | Tap link | Role-filtered | Navigates & closes | — |
| `OVR-006` | Logout Confirmation | Dialog (Tier 1) | `OVR-003 → Sign Out` | Confirm | Any admin | Clears session & navigates to `/login` | Clears local session + notice |
| `OVR-007` | User Detail Drawer | Drawer | `USER-001` row / direct URL | `:id` UUID | `users:read` | Opens `/users/:id` preserving list | Inline error + Retry in drawer |
| `OVR-008` | Room Detail Drawer | Drawer | `ROOM-001` row / direct URL | `:id` UUID | `rooms:read` | Opens `/rooms/:id` preserving list | Inline error + Retry in drawer |
| `OVR-009` | Restrict Room Access Dialog | Dialog (Tier 2) | `USER-003` | Toggle + reason (`>=5` chars) | `users:write` | Closes, toast, refreshes list & drawer | Stays open, inline error |
| `OVR-010` | Suspend / Unsuspend User Dialog | Dialog (Tier 2) | `USER-003` | Action + reason (`>=5` chars) | `users:write` | Closes, toast, refreshes list & drawer | Stays open (`400` self / `403` role) |
| `OVR-011` | Toggle Room Chat Dialog | Dialog (Tier 1) | `ROOM-005` | Confirm (+ optional reason) | `rooms:moderate` | Closes, toast, refreshes room | Stays open, inline error |
| `OVR-012` | End Room Confirmation | Dialog (Tier 2) | `ROOM-005` | Reason (`>=5` chars) | `rooms:moderate` | Closes, toast, refreshes list & drawer | Stays open, inline error |
| `OVR-013` | Report Details & Resolution Drawer | Drawer | `MOD-001` row | Status + resolution note | `moderation:write` | Closes or refreshes row, toast | Stays open, inline error |
| `OVR-014` | Unban Room Entry Dialog | Dialog (Tier 1) | `MOD-005` | Confirm (+ optional reason) | `moderation:write` | Closes, toast, refreshes table | Stays open, inline error |
| `OVR-015` | Edit Account Entitlements Dialog | Dialog (Tier 2) | `SUB-002` | Plan + optional 5 overrides + reason | `subscriptions:write` | Closes, toast, refreshes table | Stays open, inline validation |
| `OVR-016` | Create / Edit Announcement Dialog | Dialog | `NOTIF-001` | Title, body, severity, active | `announcements:write` | Closes, toast, refreshes list | Stays open, inline validation |
| `OVR-017` | All-User Broadcast Confirmation | Dialog (Tier 3) | `NOTIF-004` | Reason + typed `BROADCAST` | `announcements:write` | Closes, toast, resets form | Stays open, inline error |
| `OVR-018` | Email Job Details Drawer | Drawer | `EMAIL-001` row | Job ID | `emails:read` | Shows metadata/error + Retry | Inline error |
| `OVR-019` | Audit Event Diff Drawer | Drawer | `AUD-001` row | Log ID | `audit:read` | Shows `before_state`/`after_state` | Inline error |
| `OVR-020` | Grant / Edit / Revoke Admin Dialog | Dialog (Tier 2/3) | `ACC-001` | User ID/email, role, notes, reason (+ typed email for `super_admin` demote/revoke) | `access:manage` | Closes, toast, refreshes table | Stays open (`409` last `super_admin`) |
