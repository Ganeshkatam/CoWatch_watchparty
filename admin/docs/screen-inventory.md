# CoWatch Admin — Screen Inventory & Backend Verification

Reconciles the approved product-level screen blueprint (**6-item horizontal navigation: `Overview · Users · Rooms · Moderation · Analytics · More`**) against the **actual** CoWatch backend (`server/routes/adminRouter.ts`, `server/routes/operatorRouter.ts`, `server/routes/mediaProxyRouter.ts`, `server/routes/mediaMetadataRouter.ts`) and live PostgreSQL 17.12 (`ymsgibplkzuxicwfhefw`).

## Status Legend

- **`LIVE`** — Backend API and database table already exist in `main` / production DB.
- **`PARTIAL`** — Read or partial backend exists; dedicated UI or mutation still pending.
- **`PROPOSED`** — Blueprint screen requires new backend API/DB before implementation.
- **`OUT OF SCOPE`** — Intentionally excluded or unsupported by CoWatch (do not fabricate).

---

## Module A — Authentication (`AUTH`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `AUTH-001` | Administrator Login | Full page | `LIVE` | Supabase Auth today (planned `POST /api/auth/login` `aud:"admin"`) |
| `AUTH-002` | Forgot Password | Full page | `PROPOSED` | Needs `app_auth` + ZeptoMail reset endpoint |
| `AUTH-003` | Password Reset | Full page | `PROPOSED` | Needs `app_auth` single-use token endpoint |
| `AUTH-004` | Email Verification | Full page (conditional) | `PARTIAL` | Backend blocks unverified (`403`); custom verify API planned |
| `AUTH-005` | Two-Factor Authentication | Full page (conditional) | `OUT OF SCOPE` | Not configured in Supabase or `app_auth` Phase 1 |
| `AUTH-006` | Authentication Recovery | Full page (conditional) | `LIVE` | Handles env/network/provider failure |
| `AUTH-007` | Session Expired | Full page / state | `LIVE` | Triggered on `401` preserving `?next=...` |
| `AUTH-008` | Access Denied | Full page | `LIVE` | `GET /api/admin/me` → `403` |
| `AUTH-009` | Logout Confirmation | Dialog | `LIVE` | `signOut()` (planned `POST /api/auth/logout`) |

## Module B — Overview (`DASH`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `DASH-001` | Platform Dashboard | Full page | `LIVE` | `GET /api/admin/overview` |
| `DASH-002` | Platform Activity | Nested page | `LIVE` | `GET /api/admin/audit-logs` |
| `DASH-003` | User Activity | Nested page | `PARTIAL` | Totals live via `/overview`; time-series needs rollup API |
| `DASH-004` | Room Activity | Nested page | `LIVE` | `/overview` + live `rooms` map + `room_lifecycle_events` |
| `DASH-005` | Platform Alerts | Nested page | `LIVE` | Derived from failed outbox, pending reports, health |
| `DASH-006` | Service Health Summary | Nested page | `LIVE` | `GET /api/admin/system/health` |

## Module C — User Management (`USER`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `USER-001` | User Directory | Full page | `LIVE` | `GET /api/admin/users` |
| `USER-002` | User Details | Full page *(or detail drawer)* | `LIVE` | `GET /api/admin/users/:id` |
| `USER-003` | User Activity | Tab | `PARTIAL` | Timestamps/status live; full event stream not tracked |
| `USER-004` | User Rooms | Tab | `LIVE` | Owned rooms in `GET /api/admin/users/:id` |
| `USER-005` | User Reports | Tab | `PARTIAL` | `public.abuse_reports` filterable |
| `USER-006` | User Audit History | Tab | `LIVE` | `GET /api/admin/audit-logs?targetType=user&targetId=:id` |
| `USER-007` | Account Restriction | Dialog | `LIVE` | `PATCH /api/admin/users/:id/access` (room creation lock) |
| `USER-008` | Account Suspension | Dialog | `LIVE` | `POST /api/admin/users/:id/suspension` (indefinite ban/suspend — see decision #2) |
| `USER-009` | Account Restoration | Dialog | `LIVE` | Same endpoint (`suspended: false` / `roomsDisabled: false`) |
| `USER-010` | Session Management | Nested page / tab | `PROPOSED` | Needs `app_auth.sessions` |
| `USER-011` | User Notification | Dialog | `LIVE` | `POST /api/admin/notifications/broadcast` (`targetUserIds`) |

*`USER-002` tabs: Overview · Activity · Watch Rooms · Reports · Administrative History.*

## Module D — Watch Room Management (`ROOM`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `ROOM-001` | Room Directory | Full page | `LIVE` | `GET /api/admin/rooms` |
| `ROOM-002` | Active Rooms | Filtered directory | `LIVE` | `GET /api/admin/rooms?status=active` |
| `ROOM-003` | Ended Rooms | Filtered directory | `LIVE` | `GET /api/admin/rooms?status=ended` |
| `ROOM-004` | Reported Rooms | Filtered directory | `PARTIAL` | Cross-link from `public.abuse_reports.target_room_id` |
| `ROOM-005` | Room Details | Full page *(or detail drawer)* | `LIVE` | `GET /api/admin/rooms/:id` |
| `ROOM-006` | Participants | Tab | `LIVE` | Live in-memory roster + `room_admissions` |
| `ROOM-007` | Room Activity | Tab | `LIVE` | `public.room_lifecycle_events` |
| `ROOM-008` | Room Moderation | Tab | `LIVE` | Chat toggle (`PATCH /chat`) + `room_bans` |
| `ROOM-009` | Room Termination | Dialog | `LIVE` | `POST /api/admin/rooms/:id/end` (live disconnect + DB + audit) |
| `ROOM-010` | Participant Removal | Dialog | `PROPOSED` | Host kick exists; admin-level kick endpoint missing |

*`ROOM-005` tabs: Overview · Participants · Activity · Moderation.*

## Module E — Content and Links (`CONT`) — Conditional

> **Verified reality:** CoWatch has **no CMS, media library, or external-link registry table**. Media lives solely in `rooms.mediaPath`, `rooms.coverPhoto` (`room_covers` bucket), `rooms.data` JSONB playlist, `room_media_sessions`, and proxy/metadata endpoints (`/proxy/*splat`, `/youtube`, `/youtubePlaylist/:playlistId`, `/metadata`).

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `CONT-001` | Content Overview | Full page | `OUT OF SCOPE` | No standalone content table |
| `CONT-002` | Content Directory | Full page | `OUT OF SCOPE` | No standalone content table |
| `CONT-003` | Content Details | Full page | `PARTIAL` | Shown via `ROOM-005` (`mediaPath`, `coverPhoto`, `room_media_sessions`) |
| `CONT-004` | External Links | Full page | `OUT OF SCOPE` | No link registry table |
| `CONT-005` | Link Details | Full page | `OUT OF SCOPE` | No link registry table |
| `CONT-006` | Reported Content | Filtered directory | `LIVE` | Covered by `MOD-002` (`abuse_reports`) |
| `CONT-007` | Link Diagnostics | Nested page | `PROPOSED` | Needs safe diagnostic probe on `mediaProxyRouter` / SSRF validator |

## Module F — Moderation (`MOD`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `MOD-001` | Moderation Overview | Full page | `LIVE` | Aggregates `abuse_reports`, `feedback/metrics`, `room_bans` |
| `MOD-002` | Report Queue | Full page | `LIVE` | `GET /api/admin/moderation/reports` (+ `GET /api/admin/feedback`) |
| `MOD-003` | Report Details | Full page | `LIVE` | Row detail (`category`, `reason`, `context`, target links) |
| `MOD-004` | Report Evidence | Tab | `PARTIAL` | Structured `context` JSONB + target room/user links (no attachment upload) |
| `MOD-005` | User Moderation History | Nested page | `LIVE` | `USER-005` + `USER-006` |
| `MOD-006` | Room Moderation History | Nested page | `LIVE` | `ROOM-007` + `room_bans` |
| `MOD-007` | Enforcement History | Full page | `LIVE` | `GET /api/admin/audit-logs` filtered to moderation actions |
| `MOD-008` | Enforcement Confirmation | Dialog | `LIVE` | Tier 1/2 confirmation dialogs |
| `MOD-009` | Report Resolution | Dialog | `LIVE` | `PATCH /api/admin/moderation/reports/:id` |

*`MOD-003` tabs: Summary · Reported Entity · Evidence · History.*

## Module G — Analytics (`ANL`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `ANL-001` | Analytics Overview | Full page | `PARTIAL` | Reuses `/overview`, `/feedback/metrics`, Redis `/timeSeries` |
| `ANL-002` | User Analytics | Nested page | `PARTIAL` | Counts live; historical cohort buckets need API |
| `ANL-003` | Room Analytics | Nested page | `PARTIAL` | Redis `/timeSeries` when metrics Redis connected |
| `ANL-004` | Engagement Analytics | Nested page | `OUT OF SCOPE` | No engagement event warehouse |
| `ANL-005` | Platform Usage | Nested page | `PARTIAL` | `account_room_usage` live |
| `ANL-006` | Export Report | Dialog | `PROPOSED` | Needs server export endpoint |

## Module H — Subscriptions and Entitlements (`SUB`)

> **Verified reality:** Entitlements are **live** (`subscription_plans`: `free` 10/5/3/4p/4h, `premium` 20/20/10/25p/24h; `account_room_limits`; `account_room_usage`). **Payments/billing are excluded** (no Stripe/Razorpay).

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `SUB-001` | Subscription Overview | Full page | `LIVE` | `GET /api/admin/subscriptions/plans` + counts |
| `SUB-002` | Plan Directory | Full page | `LIVE` | `GET /api/admin/subscriptions/plans` |
| `SUB-003` | Plan Details | Full page | `LIVE` | Plan row details |
| `SUB-004` | Create Plan | Full page / dialog | `PROPOSED` | Missing API (plans DB-seeded) |
| `SUB-005` | Edit Plan | Full page / dialog | `PROPOSED` | Missing API (plans DB-seeded) |
| `SUB-006` | User Subscriptions | Full page | `LIVE` | `GET /api/admin/subscriptions/accounts` |
| `SUB-007` | Entitlement Management | Full page | `LIVE` | `PATCH /api/admin/subscriptions/accounts/:userId` (5 overrides) |
| `SUB-008` | Usage Overview | Full page | `LIVE` | `account_room_usage` joined in `/accounts` |
| `SUB-009` | Subscription Change Confirmation | Dialog | `LIVE` | Tier 2 confirmation + audit log |

## Module I — Notifications (`NOT`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `NOT-001` | Notification Overview | Full page | `LIVE` | Announcements + broadcast summary |
| `NOT-002` | Notification Directory | Full page | `LIVE` | `GET /api/admin/announcements` |
| `NOT-003` | Notification Details | Full page | `LIVE` | Announcement record detail |
| `NOT-004` | Create Announcement | Full page | `LIVE` | `POST /api/admin/announcements` |
| `NOT-005` | Edit Announcement | Full page | `LIVE` | `PATCH /api/admin/announcements/:id` |
| `NOT-006` | Schedule Announcement | Dialog | `PARTIAL` | DB has `announcements` active/date fields; verify scheduler |
| `NOT-007` | Audience Configuration | Nested page / section | `LIVE` | All verified users or explicit `targetUserIds` |
| `NOT-008` | Delivery Status | Tab | `PARTIAL` | Broadcast returns created count; no per-read tracking view |
| `NOT-009` | Notification History | Full page | `PARTIAL` | Derived from `audit-logs?action=notification.broadcast` |

## Module J — Email Operations (`MAIL`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `MAIL-001` | Email Operations Overview | Full page | `LIVE` | `GET /api/admin/emails/summary` |
| `MAIL-002` | Processing Status | Nested page | `LIVE` | `email_outbox` status breakdown |
| `MAIL-003` | Delivery History | Full page | `LIVE` | `GET /api/admin/emails/outbox` |
| `MAIL-004` | Failed Email Jobs | Full page | `LIVE` | `GET /api/admin/emails/outbox?status=failed` |
| `MAIL-005` | Email Details | Full page | `LIVE` | Job metadata, error, attempts (no secrets) |
| `MAIL-006` | Webhook Processing | Nested page | `OUT OF SCOPE` | Disabled by owner (`ZEPTOMAIL_WEBHOOK_SECRET` unset) |
| `MAIL-007` | Retry Confirmation | Dialog | `LIVE` | `POST /api/admin/emails/outbox/:id/retry` |

*(Suppression management `GET/DELETE /api/admin/emails/suppressions` is also `LIVE` under `MAIL-003` / Email Operations.)*

## Module K — System Operations (`SYS`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `SYS-001` | System Health Overview | Full page | `LIVE` | `GET /api/admin/system/health` |
| `SYS-002` | API Health | Nested page | `LIVE` | Uptime, memory, runtime |
| `SYS-003` | Database Health | Nested page | `LIVE` | PG ping + `pg_cron` jobs (`#1`, `#3`, `#4`) |
| `SYS-004` | Redis Health | Nested page | `LIVE` | Core/edge/metrics + `GET /stats/redis` |
| `SYS-005` | Worker Health | Nested page | `LIVE` | `email-service` `/healthz` (`configured` flag) |
| `SYS-006` | Service Metrics | Nested page | `LIVE` | `GET /stats`, `GET /timeSeries` |
| `SYS-007` | Operational Logs | Full page | `OUT OF SCOPE` | Managed by hosting provider; no log-stream API |
| `SYS-008` | Service Diagnostics | Full page | `PARTIAL` | TURN (`STUN-only`/relay) + safe checks (no secrets) |

## Module L — Audit Logs (`AUD`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `AUD-001` | Audit Log Overview | Full page | `LIVE` | `GET /api/admin/audit-logs` |
| `AUD-002` | Audit Event Directory | Full page | `LIVE` | Filterable immutable log table |
| `AUD-003` | Audit Event Details | Full page | `LIVE` | `before_state` / `after_state`, reason, IP, UA |
| `AUD-004` | Administrator Activity | Nested page | `LIVE` | Filter by `actor_id` |
| `AUD-005` | Actor Details | Nested page | `LIVE` | Cross-links to `USER-002` / `ACL-003` |
| `AUD-006` | Audit Export | Dialog | `PROPOSED` | Needs server export endpoint |

## Module M — Access Control (`ACL`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `ACL-001` | Access Control Overview | Full page | `LIVE` | `GET /api/admin/access/members` |
| `ACL-002` | Administrator Directory | Full page | `LIVE` | Active & revoked `admin_members` |
| `ACL-003` | Administrator Details | Full page | `LIVE` | Member role, notes, grant/revoke timestamps |
| `ACL-004` | Role Directory | Full page | `LIVE` | Fixed 4 roles (`super_admin`, `moderator`, `support`, `analyst`) |
| `ACL-005` | Role Details | Full page | `LIVE` | `ROLE_PERMISSIONS` readout |
| `ACL-006` | Create Role | Full page / dialog | `OUT OF SCOPE` | DB CHECK constraint fixes 4 roles |
| `ACL-007` | Edit Role | Full page / dialog | `OUT OF SCOPE` | Permissions defined in code (`adminAuth.ts`) |
| `ACL-008` | Permission Management | Nested page | `LIVE` | Assign/change member role (`PATCH /access/members/:userId`) |
| `ACL-009` | Administrator Invitation | Full page / dialog | `LIVE` | Grant to existing verified user (`POST /access/members`) |
| `ACL-010` | Access Change Confirmation | Dialog | `LIVE` | Tier 2/3 (`409` protects last `super_admin`) |
| `ACL-011` | Permission History | Nested page | `LIVE` | `AUD-002?targetType=admin_member` |

## Module N — Administrator Profile and Settings (`SET`)

| ID | Screen | Type | Backend Status | Verified Basis |
| --- | --- | --- | --- | --- |
| `SET-001` | Administrator Profile | Full page | `LIVE` | `GET /api/admin/me` |
| `SET-002` | Edit Profile | Full page | `PROPOSED` | Needs self-service profile PATCH |
| `SET-003` | Security Settings | Full page | `PARTIAL` | Role/session readout today; password/MFA future |
| `SET-004` | Password Management | Nested page | `PROPOSED` | Planned `app_auth` `POST /api/auth/change-password` |
| `SET-005` | Two-Factor Settings | Nested page | `OUT OF SCOPE` | Reserved future slot (MFA not implemented) |
| `SET-006` | Active Sessions | Nested page | `PROPOSED` | Planned `app_auth.sessions` |
| `SET-007` | Appearance Settings | Full page | `LIVE` | `ThemeContext` (`Light` / `Dark` / `System`) |
| `SET-008` | Notification Preferences | Full page | `PROPOSED` | Not separated from customer preferences |
| `SET-009` | Application Preferences | Full page | `PARTIAL` | Default page size / local UI prefs |

## Global Overlays (`OVR`)

| ID | Overlay | Trigger |
| --- | --- | --- |
| `OVR-001` | Global Search | Search control |
| `OVR-002` | Notifications Menu | Bell icon |
| `OVR-003` | Administrator Menu | Profile control |
| `OVR-004` | Theme Selector | Appearance control (`Light` / `Dark` / `System`) |
| `OVR-005` | Filter Menu | Filter control |
| `OVR-006` | Date Range Selector | Date filter |
| `OVR-007` | Confirmation Dialog | Destructive actions (3-tier safeguard) |
| `OVR-008` | Detail Drawer | Contextual inspection |
| `OVR-009` | Export Dialog | Export action (`PROPOSED` API) |
| `OVR-010` | Keyboard Shortcuts | Shortcut trigger (`?`) |
| `OVR-011` | Command Palette | `Ctrl/Cmd+K` |
| `OVR-012` | Session Warning | Session nearing expiry |
| `OVR-013` | Unsaved Changes Dialog | Navigation with dirty edits |

## Resolved Status of the 6 Product Decisions (From Actual Code & Live DB)

1. **Multiple admin roles vs single owner:** Already supports **4 roles** (`super_admin`, `moderator`, `support`, `analyst`) in `public.admin_members` and `server/utils/adminAuth.ts` (**live**).
2. **Suspension vs permanent ban:** Backend currently uses **one indefinite suspension toggle** (`POST /api/admin/users/:id/suspension`) plus separate **room-creation restriction** (`PATCH /access`). Separate permanent-ban flag would require a new decision.
3. **Terminate active rooms:** **Already implemented** (`POST /api/admin/rooms/:id/end`) with live Socket.IO teardown, DB persistence, and audit logging.
4. **Platform announcements in v1:** **Already implemented** (`GET/POST/PATCH/DELETE /api/admin/announcements` + `POST /api/admin/notifications/broadcast`).
5. **Subscriptions live or future:** **Entitlements & quotas are live** (`free` / `premium` plans + 5 overrides). **Billing/payments are NOT implemented** (excluded).
6. **Mandatory MFA:** **Not implemented** yet (`AUTH-005` / `SET-005` reserved for future once `app_auth` is complete).

## Implementation Priorities (Aligned with Blueprint)

| Priority | Modules |
| --- | --- |
| **P0** | Authentication (`AUTH`), application shell, access control (`ACL`) |
| **P1** | Dashboard (`DASH`), users (`USER`), rooms (`ROOM`), moderation (`MOD`), audit logs (`AUD`) |
| **P2** | Analytics (`ANL`), notifications (`NOT`), system health (`SYS`) |
| **P3** | Subscriptions (`SUB`), email operations (`MAIL`), diagnostics (`CONT-007` / `SYS-008`) |
