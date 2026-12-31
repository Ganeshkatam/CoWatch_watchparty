# CoWatch Admin — Implementation Progress

**Current Phase:** Foundation Phase **Complete (Local)** — awaiting review/approval before pushing, deploying, or starting individual screen mockups.

## Completed in Foundation Phase
- [x] Inspected real repo layout (`src/`, `server/`, `email-service/`, `admin/`), `public.admin_members` CHECK constraint, and live DB baseline (`ymsgibplkzuxicwfhefw`).
- [x] Verified **Graphite + Burnt Orange** Light/Dark/System token system (`admin/src/theme/tokens.css`, `ThemeContext.tsx`, zero-FOUC `<script>` in `admin/index.html`).
- [x] Re-mapped legacy `admin/src/styles.css` custom properties onto Graphite + Burnt Orange tokens — **zero violet/purple left anywhere in `admin/src/`**.
- [x] Upgraded `admin/src/theme/components.css` with **floating pill-style horizontal primary navigation** (`no permanent sidebar`) + `.cw-auth-screen` / `.cw-auth-card`.
- [x] Built reusable zero-dependency `.cw-*` component library (`ui`, `navigation`, `data-display`, `forms`, `feedback`, `operational`, `layouts`).
- [x] Added `admin/src/lib/permissions.ts` (`buildAdminNavEntries`, `buildSearchDestinations`, `formatRoleLabel`) reflecting the real backend permission array.
- [x] Rebuilt `admin/src/pages/LoginPage.tsx` on `.cw-*` foundation with inline validation, password reveal toggle, env-check alert, and theme switch.
- [x] Wired `admin/src/App.tsx` with `ToastProvider`, `AdminApplicationShell` (6-item horizontal pill nav: `Overview · Users · Rooms · Moderation · Analytics · More`), `Ctrl/Cmd+K` quick-navigation modal, `Access Denied`, `Loading`, `PermissionGate`, `ConfirmationDialog` logout confirm, honest `/analytics` foundation state (zero fake charts), and real `/account` settings page (identity, permissions, `Light`/`Dark`/`System` segmented control, sign out).
- [x] Created/updated required docs under `admin/docs/`: `implementation-plan.md`, `architecture.md`, `authentication-authorization.md`, `component-architecture.md`, `implementation-progress.md`.

## Remaining Blockers / Pending Approvals
1. **Production config & deploy (not executed):** Set `ADMIN_ORIGINS` on hosted API server and deploy `admin/` to its dedicated Vercel project/domain.
2. **RBAC schema migration (not executed):** Live `public.admin_members` has 4 roles (`super_admin`, `moderator`, `support`, `analyst`) vs target 5 roles (`platform_owner`, `super_admin`, `admin`, `moderator`, `read_only`). Needs approved migration.
3. **Custom auth (`app_auth`) decision:** Separate migration plan exists at `docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md` (unstarted).
4. **CI integration:** `.github/workflows/nodejs.yml` does not yet run `admin/` build/audit/tests.
5. **Individual screen mockups:** Legacy pages (`admin/src/pages/*`) remain routed and functional on real APIs inside the new shell; visual migration onto `.cw-*` tables/drawers awaits screen-by-screen mockup approval.

## Recommended Next Phase
Review the live **Graphite + Burnt Orange** foundation locally (`npm --prefix admin run dev`), then either:
- Approve **RBAC reconciliation migration** (`4 → 5` roles), **or**
- Begin **screen-by-screen mockups & visual migration** starting with `AUTH-001` Login and `DASH-001` Overview.
