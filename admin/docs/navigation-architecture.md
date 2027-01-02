# CoWatch Admin — Navigation Architecture

**Horizontal top navigation — NO permanent sidebar.** Keeps the header uncluttered with **6 primary destinations** and groups secondary modules under the structured **`More`** dropdown menu.

## 1. Main Header Structure (`60px` Sticky Top Bar)

- **Left:** `CW` monogram (`#E1642D`) + `CoWatch` + `ADMIN` pill + optional `PROD`/`STAGING` badge.
- **Center (6 primary destinations, permission-filtered — unauthorized items excluded from render):**

| Primary Destination | Secondary Destinations | Required Permission |
| --- | --- | --- |
| **Home** (`/`) | Dashboard (`DASH-001`), activity (`DASH-002..004`), alerts (`DASH-005`), health summary (`DASH-006`) | `overview:read` |
| **Users** (`/users`) | Directory (`USER-001`), details (`USER-002`), restrictions (`USER-007..009`) | `users:read` |
| **Rooms** (`/rooms`) | Active (`ROOM-002`), ended (`ROOM-003`), reported (`ROOM-004`), details (`ROOM-005`) | `rooms:read` |
| **Moderation** (`/moderation`) | Overview (`MOD-001`), report queue (`MOD-002`), feedback triage, enforcement history (`MOD-007`) | `moderation:read` |
| **Analytics** (`/analytics`) | Overview (`ANL-001`), users (`ANL-002`), rooms (`ANL-003`), platform usage (`ANL-005`) | `overview:read` / `system:read` |
| **More ▾** | Subscriptions (`SUB-001`), Notifications (`NOT-001`), Email Operations (`MAIL-001`), System Health (`SYS-001`), Audit Logs (`AUD-001`), Access Control (`ACL-001`), Platform Settings (`SET-001`) | Per-item permission (menu hides unauthorized items; personal Account Settings live exclusively under the Profile menu at `/account`) |

- **Right global controls:** Search (`OVR-001` / `OVR-011`) · Notifications (`OVR-002`) · Theme (`OVR-004`: Light / Dark / System) · Administrator Profile (`OVR-003`).

## 2. Active State & Visual Rules
- Active top-level item uses **Burnt Orange** (`--brand-primary-soft` bg, `--brand-primary` border, high-contrast text `--brand-text-on-soft`) with no bottom underline bar.
- `More` dropdown stays highlighted whenever the active route belongs to any child module under `More`.
- Header surface inherits active theme (`--bg-surface`, bottom divider `--divider`). Zero violet or blue branding.

## 3. Secondary Navigation, Tabs & Breadcrumbs
- **Record detail tabs:**
  - `USER-002`: `Overview` · `Activity` · `Watch Rooms` · `Reports` · `Administrative History`
  - `ROOM-005`: `Overview` · `Participants` · `Activity` · `Moderation`
  - `MOD-003`: `Summary` · `Reported Entity` · `Evidence` · `History`
- **Breadcrumbs:** Positioned directly beneath the top bar (`Parent / Current / Entity ID`) linking to parent destinations.
- **Directory filters:** Preserved across pagination and synced to URL query parameters (`q`, `status`, `sort`, `page`, `pageSize`).

## 4. Access Channels & Direct URLs
- Every full page and nested record route (`/users/:id`, `/rooms/:id`, `/moderation/reports/:id`, `/audit-logs/:id`) checks authentication & permissions on direct load/refresh.
- Unauthenticated visit redirects to `/login?next=<path>`; unauthorized visit renders `AUTH-008` Access Denied; session expiry redirects cleanly via `AUTH-007`.
- **Responsive:** Desktop shows all 6 center items; tablet tightens spacing and collapses global search to icon-only; mobile (`<768px`) collapses center items into a bottom-sheet `Menu` (`AdminApplicationShell` drawer) featuring a balanced 2-column primary icon-tile grid (`Home` spanning full width when odd) and a bordered card list for `More` items, animated with `gsap.matchMedia()`.
