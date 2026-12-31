# 07 — UI/UX Specification & Screen Inventory

This document defines the visual language, navigation shell, interaction states, and screen inventory for **review and individual screen mockups** prior to any UI redesign or enhancement.

## 1. Visual System (`admin/src/styles.css`)

Dark operations palette designed for low eye-strain during moderation and incident triage:

| Token | Value | Usage |
| --- | --- | --- |
| `--bg-root` | `#0a0b10` | App canvas |
| `--bg-surface` | `#11131a` | Sidebar, primary panels |
| `--bg-elevated` | `#171a24` | Cards, modals, tables |
| `--bg-hover` | `#1e2230` | Interactive hover rows |
| `--border` / `--border-strong` | `#252938` / `#32374a` | Dividers & inputs |
| `--text-primary` / `--text-secondary` / `--text-muted` | `#eef0f6` / `#9aa1b8` / `#6c738a` | Hierarchy |
| `--accent` / `--accent-soft` | `#6c63ff` / `rgba(108,99,255,0.14)` | Active nav, primary CTA, role badge |
| `--success` / `--warning` / `--danger` / `--info` | `#22c55e` / `#f59e0b` / `#ef4444` / `#38bdf8` | Status badges & alerts |
| Radius | `10px` (`--radius`) / `6px` (`--radius-sm`) | Cards / controls |
| Typography | System UI stack (`Inter`, `Segoe UI`, `Roboto`), `14px` base | High density legibility |

## 2. Application Shell (`admin/src/components/Layout.tsx`)

- **Left sticky sidebar (`248px`):** Brand mark (`CW` + `CoWatch Admin / Platform Operations`), permission-filtered vertical navigation (`NAV_ITEMS` filtered by `hasPermission(perm)` — unauthorized links are excluded from render, not merely disabled), signed-in principal card (display name/email + role badge), and `Sign Out` button.
- **Main workspace (`1fr`):** Scrollable single-column content area with page header (title, subtitle, primary action/refresh), KPI strip where relevant, filter bar, data table, pagination footer.
- **Auth gates (`admin/src/App.tsx`):**
  - Verifying session → centered loading card
  - Authenticated non-admin (`403`) → centered Access Denied card with `Sign Out`
  - Unauthenticated → `LoginPage`

## 3. Required UI States (Every Screen)

1. **Loading:** Explicit loading indicator/skeleton text while fetching.
2. **Empty:** Clear empty-state message explaining zero matching records.
3. **Error:** Inline error banner with retry option (never silent failures or `window.alert`).
4. **Success:** Clear inline confirmation / toast-like banner after mutations.
5. **Permission Denied:** Route-level `<PermissionNotice label="..." />` when navigating directly to an unauthorized path; mutating buttons conditionally excluded when lacking `:write` / `:moderate` / `:manage` permission.
6. **Destructive Confirmation:** Custom in-app modal requiring explicit confirmation (and reason input where required by API) — zero native `window.confirm` / `window.prompt`.

## 4. Screen Inventory (For Individual Mockup Review)

| # | Route | Existing Component | Mockup Focus & Proposed Refinements |
| --- | --- | --- | --- |
| 0 | *(unauthenticated)* | `LoginPage.tsx` | Centered card, clear env-misconfig warning, inline auth errors (adaptable to custom auth login later) |
| 1 | `/` | `OverviewPage.tsx` | KPI grid (users, rooms, occupancy, reports, feedback, emails, admins), alert banner, compact health cards |
| 2 | `/users` | `UsersPage.tsx` | Search/filter table + toggle access/suspend modals; **add `UserDetailModal` mockup** |
| 3 | `/rooms` | `RoomsPage.tsx` | Status/type filter table + chat toggle/force-end modals; **add `RoomDetailModal` mockup** |
| 4 | `/moderation` | `ModerationPage.tsx` | 3-tab view (Abuse Reports, Feedback Triage, Room Bans) with inline resolution & `409` conflict feedback |
| 5 | `/subscriptions` | `SubscriptionsPage.tsx` | Plan cards (`free`/`premium`) + account limits table; **add 5-override edit modal mockup** |
| 6 | `/notifications` | `NotificationsPage.tsx` | Announcements CRUD + broadcast composer modal with recipient confirmation |
| 7 | `/emails` | `EmailsPage.tsx` | Summary cards + Outbox tab (with Retry) + Suppressions tab (with Remove); webhook disabled notice |
| 8 | `/system` | `SystemPage.tsx` | Service health cards (API, DB + `pg_cron`, Redis, `email-service`, TURN) with degraded warnings |
| 9 | `/audit-logs` | `AuditLogsPage.tsx` | Read-only filterable log table; **add expandable `before_state` / `after_state` diff drawer mockup** |
| 10 | `/access` | `AccessControlPage.tsx` | `admin_members` table + Grant/Edit/Revoke modals; **add role permission matrix preview** |

## 5. Accessibility & Interaction Notes

- All icon-only or compact action buttons must carry descriptive labels / `title` attributes.
- Respect `prefers-reduced-motion: reduce`; if motion is introduced during implementation, use `gsap` with proper React cleanup (per repository guidelines).
- Color is never the sole status indicator — pair status dots/badges with explicit text labels (`active`, `ended`, `suspended`, `degraded`).
- Narrow viewport behavior (tablet/small laptop): mockups should define sidebar collapse and horizontal table scroll wrapper.
