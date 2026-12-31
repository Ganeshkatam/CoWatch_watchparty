# CoWatch Admin — Navigation Architecture

Defines the complete **horizontal top-navigation hierarchy** (no permanent sidebar), route conventions, breadcrumbs, global search, and direct-URL rules. Every destination references a stable ID from [screen-inventory.md](./screen-inventory.md).

## 1. Primary Navigation (Sticky Horizontal Top Bar — `60px`)

Unauthorized items are **excluded from rendering** (never shown disabled).

| Slot | Item | Target / Submenu | Required Permission |
| --- | --- | --- | --- |
| **Left** | `CW CoWatch ADMIN` + env pill (`PROD`/`STAGING`) | `/` (`DASH-001`) | Any admin |
| **Center** | `Overview` | `/` (`DASH-001`) | `overview:read` |
| **Center** | `Users` | `/users` (`USER-001`) | `users:read` |
| **Center** | `Rooms` | `/rooms` (`ROOM-001`) | `rooms:read` |
| **Center** | `Moderation ▾` | Abuse Reports (`/moderation/reports`, `MOD-001`), Feedback Triage (`/moderation/feedback`, `MOD-004`), Room Bans (`/moderation/bans`, `MOD-005`) | `moderation:read` |
| **Center** | `Subscriptions ▾` | Plans (`/subscriptions`, `SUB-001`), Account Entitlements (`/subscriptions/accounts`, `SUB-002`) | `subscriptions:read` |
| **Center** | `Operations ▾` | Announcements (`/announcements`, `NOTIF-001`), Broadcasts (`/broadcasts`, `NOTIF-004`*), Email Outbox (`/emails/outbox`, `EMAIL-001`), Email Suppressions (`/emails/suppressions`, `EMAIL-005`), System Health (`/system`, `SYS-001`), Audit Logs (`/audit-logs`, `AUD-001`) | Per-item permission (group hidden if 0 items visible) |
| **Center** | `Access` | `/access` (`ACC-001`) | `access:manage` (`super_admin`) |
| **Right** | Global Search (`Ctrl+K`) | Opens `OVR-001` | Any admin |
| **Right** | Alerts Bell | Opens `OVR-002` | Any admin |
| **Right** | Admin Avatar Menu | Opens `OVR-003` (Theme `Light`/`Dark`/`System`, Account `/account`, Sign Out `OVR-006`) | Any admin |

*\*`Broadcasts` requires `announcements:write`.*

## 2. Secondary Navigation & Tab Rules

- **No permanent sidebar** on desktop, tablet, or mobile.
- **Drawer tabs** (inside `USER-003` `/users/:id` and `ROOM-005` `/rooms/:id`): rendered via `<Tabs>` with `?tab=...` query parameter so deep links reopen the exact tab.
- **List view filters** (`USER-002`, `ROOM-002`, `ROOM-003`, `MOD-002`, `EMAIL-002`): rendered in `<TableToolbar>`, never duplicated as extra top-nav items.
- **Dropdown active highlighting:** Group button shows Burnt Orange active tint whenever the current route matches any child path prefix.

## 3. Breadcrumb Hierarchy

Displayed directly beneath the top bar inside `<PageHeader>` on nested and detail routes (omitted or single label on top-level `/`):

| Route | Breadcrumb Trail |
| --- | --- |
| `/` | `Overview` |
| `/users` | `Platform / Users` |
| `/users/:id` | `Platform / Users / <short-uuid>` *(list visible behind drawer on desktop)* |
| `/rooms` | `Platform / Rooms` |
| `/rooms/:id` | `Platform / Rooms / <joining_id or short-uuid>` |
| `/moderation/reports` | `Moderation / Abuse Reports` |
| `/moderation/feedback` | `Moderation / Feedback Triage` |
| `/moderation/bans` | `Moderation / Room Bans` |
| `/subscriptions` | `Subscriptions / Plans` |
| `/subscriptions/accounts` | `Subscriptions / Account Entitlements` |
| `/announcements` | `Operations / Announcements` |
| `/broadcasts` | `Operations / Notification Broadcast` |
| `/emails/outbox` | `Operations / Email Outbox` |
| `/emails/suppressions` | `Operations / Email Suppressions` |
| `/system` | `Operations / System Health` |
| `/audit-logs` | `Operations / Audit Logs` |
| `/access` | `Access Control / Administrators` |
| `/account` | `Account / Settings` |

## 4. Access Channel Matrix

| Channel | Reachable Screens |
| --- | --- |
| **1. Main top navigation** | `DASH-001`, `USER-001`, `ROOM-001`, `MOD-001`, `MOD-004`, `MOD-005`, `SUB-001`, `SUB-002`, `NOTIF-001`, `NOTIF-004`, `EMAIL-001`, `EMAIL-005`, `SYS-001`, `AUD-001`, `ACC-001` |
| **2. Profile menu (`OVR-003`)** | `PROF-001` (`/account`), Theme Switch, `OVR-006` (Sign Out) |
| **3. Global search (`OVR-001`)** | All permitted top-level pages + direct lookup by user UUID/email (`USER-003`) or room UUID/`joining_id` (`ROOM-005`) |
| **4. Notifications menu (`OVR-002`)** | `SYS-001`, `MOD-001?status=pending`, `EMAIL-001?status=failed` |
| **5. Contextual / related records** | `USER-003 ↔ ROOM-005`, `MOD-003 → USER-003 / ROOM-005`, `ACC-001 → AUD-001?targetType=admin_member`, `USER-003 → AUD-001?targetType=user&targetId=:id` |
| **6. Direct URL & refresh** | Every Full Page and Drawer route (`/users/:id`, `/rooms/:id`, `/moderation/reports/:id`, `/audit-logs/:id`) restores state directly from URL path + query params (`q`, `status`, `sort`, `page`, `pageSize`, `tab`) |

## 5. Back Navigation & Deep-Link Behaviour

- Closing a URL-addressable drawer (`USER-003`, `ROOM-005`, `MOD-003`, `AUD-002`) navigates back to its parent list preserving the active query string (`q`, `status`, `page`, etc.).
- Direct entry to `/users/:id` with no prior history renders `USER-001` underneath and opens the `USER-003` drawer immediately; closing returns to `/users`.
- Unauthenticated direct entry to any protected route redirects to `/login?next=<encoded-path>` and restores `<next>` upon successful admin verification.
- Authenticated non-admin or revoked admin hitting any route redirects to `/access-denied` (`AUTH-008`).
- Unknown routes redirect safely to `/` (or `/login` when unauthenticated).

## 6. Responsive Adaptation

- **Desktop (`>= 1024px`):** Full center links + `Search Ctrl K` button + alerts + avatar menu.
- **Tablet (`768px–1023px`):** Tightened link padding; lower-frequency links fold into `Operations ▾`; search collapses to icon button.
- **Mobile (`< 768px`):** Center links hidden; hamburger opens `OVR-005` slide-over drawer inheriting active Graphite + Burnt Orange theme tokens; detail drawers fill `100vw`.
