# CoWatch Admin — Implementation Plan

Phased delivery plan for the independent CoWatch Platform Admin Panel (`admin/`), grounded strictly in the actual repository and live PostgreSQL 17.12 database (`ymsgibplkzuxicwfhefw`).

## Phase 1 — Foundation Phase *(Current — Completed in this Milestone)*
- Independent `admin/` app bootstrap (`package.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.env.example`, gitignored `admin/.env`).
- **Graphite + Burnt Orange** semantic design tokens (`Light`, `Dark`, `System`, zero-FOUC boot, zero violet/purple/blue brand accents).
- Horizontal **pill-style 6-item primary navigation** (`Overview · Users · Rooms · Moderation · Analytics · More`) with **no permanent sidebar**, `Ctrl/Cmd+K` quick navigation, alerts popover, profile/theme menu, mobile slide-over drawer.
- Reusable zero-dependency `.cw-*` component foundation (`ui`, `navigation`, `data-display`, `forms`, `feedback`, `operational`, `layouts`).
- Auth integration against the **verified existing backend contract** (`Supabase Auth` + `/api/admin/me` + `public.admin_members`), `LoginPage`, `Access Denied`, `Loading`, `Error`, `Empty`, `PermissionGate`, `ConfirmationDialog`, `/account`, and honest `/analytics` foundation state.
- Automated component, theme, token-parity, isolation, and RBAC tests.

## Phase 2 — RBAC Reconciliation & `app_auth` Decision *(Requires Explicit Approval)*
- Reconcile live 4-role colon-notation schema (`super_admin`, `moderator`, `support`, `analyst`) → target 5-role dot-notation model (`platform_owner`, `super_admin`, `admin`, `moderator`, `read_only`) + 23 action-level keys.
- Decide whether to apply `docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md` (move auth off Supabase into non-exposed `app_auth` schema) before building self-service password/session/MFA screens.
- Add backend rank-dominance guards (prevent admin-on-admin suspend, moderator restoring security-suspended user, non-owner modifying `super_admin`).

## Phase 3 — Individual Screen Mockups & Module Upgrades *(One Screen at a Time)*
1. Approve mockups (Light & Dark) starting with `AUTH-001` Login → `DASH-001` Overview → `USER-001/002` → `ROOM-001/005` → `MOD-001..009` → `SUB` / `NOT` / `MAIL` / `SYS` / `AUD` / `ACL` / `SET`.
2. Migrate existing pages in `admin/src/pages/*` from legacy CSS bridge onto the `.cw-*` component foundation, adding `UserDetailDrawer`, `RoomDetailDrawer`, `AuditDiffDrawer`, and 5-override entitlement modal.

## Phase 4 — Deployment & Certification
- Set `ADMIN_ORIGINS` on production API host (`server/`).
- Deploy `admin/` as an independent Vercel project with `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_URL`.
- Add `admin/` audit, build, and `adminRouter.test.ts` + `components.test.ts` to `.github/workflows/nodejs.yml`.
- Execute live smoke tests for every role & security invariant.
