# CoWatch Platform Admin Panel Implementation Plan

**Goal:** Build a completely independent, production-grade CoWatch Platform Admin Panel under `admin/` (deployed on its own domain, zero shared frontend code/dependencies with the customer app) backed by strict server-side RBAC, immutable audit logging, and real Express/PostgreSQL/Redis/Supabase Auth endpoints.

**Architecture:** The existing customer app stays untouched at repository root (`src/`, `package.json`, `vite.config.ts`) to preserve current Vercel deployment and CI without breaking customer flows — equivalent to `web/` in the conceptual layout. A new fully isolated `admin/` React + Vite + TypeScript application (own `package.json`, `node_modules`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.env.example`, and Supabase Auth client) communicates solely with explicitly authorized `/api/admin/*` routes on the existing Express backend (`server/`).

**Tech Stack:**
- Admin frontend: React 18, TypeScript 5.9, Vite 7, React Router 6, `@supabase/supabase-js`, `lucide-react`, custom CSS design tokens (no shared packages or UI code with root app).
- Backend: Existing Express 5, `pg`, `ioredis`, `@supabase/supabase-js` admin client.
- Database: Existing Supabase PostgreSQL 17.12 (`ymsgibplkzuxicwfhefw`), existing RLS model.

## Global Constraints
- Zero imports from root `src/` or root `package.json` inside `admin/`.
- Zero changes to customer-facing UI or existing customer API contracts.
- Never expose `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `STATS_KEY`, or provider tokens to the browser.
- Bearer JWT auth only (no ambient cookies → CSRF-safe, plus Origin validation for defense-in-depth on mutating requests).
- All privileged mutations require explicit role permission checks server-side AND append an immutable row to `public.admin_audit_logs`.
- Never fabricate statistics or show mock data.
- Never push commits, deploy, or apply live DB migrations without explicit approval.

## Architectural Discovery & Gap Analysis
- **Existing reusable backend:**
  - `server/utils/operatorAuth.ts`: verifies `STATS_KEY` (header-only) or Supabase JWT with `app_metadata.role === 'admin' | is_admin === true`.
  - `server/routes/operatorRouter.ts`: `/stats`, `/stats/redis`, `/timeSeries`, `GET /api/admin/feedback`, `PATCH /api/admin/feedback/:id/status`, `GET /api/admin/feedback/metrics`.
  - `server/utils/getStats.ts`, `server/utils/redis.ts`, `server/utils/postgres.ts`, `server/utils/supabase.ts`.
  - Existing DB tables: `profiles`, `rooms`, `room_admissions`, `room_bans`, `room_invitations`, `room_lifecycle_events`, `abuse_reports`, `feedback`, `announcements`, `notifications`, `email_outbox`, `email_delivery_suppressions`, `subscription_plans`, `account_room_limits`, `account_room_usage`.
- **Identified gaps:**
  - **No `public.admin_members` RBAC table** (live `auth.users` currently has `0` users with `app_metadata.role === 'admin'`).
  - **No immutable `public.admin_audit_logs` table**.
  - **No `/api/admin/*` APIs** for overview, users, rooms, abuse reports, room bans, subscriptions/entitlements, announcements, email outbox/suppressions, system health, audit logs, or access control.
  - **`CORS` in `server/server.ts`** only allows `ALLOWED_ORIGINS` + `APP_URL`; needs configurable `ADMIN_ORIGINS`.
- **Structural deviation noted:** Existing customer app remains at repo root (`src/`) rather than moving into `web/` to avoid breaking live customer deployments, CI workflows, and file-deletion rules. `admin/` sits cleanly alongside `server/` and `email-service/`.

## Role & Permission Matrix (Least Privilege)
| Permission | `super_admin` | `moderator` | `support` | `analyst` |
| --- | :---: | :---: | :---: | :---: |
| `overview:read` | ✓ | ✓ | ✓ | ✓ |
| `users:read` | ✓ | ✓ | ✓ | ✓ |
| `users:write` (enable/disable room access, ban/unban auth) | ✓ | ✓ | — | — |
| `rooms:read` | ✓ | ✓ | ✓ | ✓ |
| `rooms:moderate` (end room, toggle chat) | ✓ | ✓ | — | — |
| `moderation:read` (abuse reports, bans, feedback) | ✓ | ✓ | ✓ | ✓ |
| `moderation:write` (triage reports/feedback, revoke bans) | ✓ | ✓ | ✓ | — |
| `subscriptions:read` | ✓ | — | ✓ | ✓ |
| `subscriptions:write` (change plan / overrides) | ✓ | — | — | — |
| `announcements:read` | ✓ | ✓ | ✓ | ✓ |
| `announcements:write` (CRUD + broadcast notification) | ✓ | — | — | — |
| `emails:read` | ✓ | — | ✓ | ✓ |
| `emails:write` (retry failed job, remove suppression) | ✓ | — | ✓ | — |
| `system:read` | ✓ | — | — | ✓ |
| `audit:read` | ✓ | ✓ | — | ✓ |
| `access:manage` (grant/update/revoke admin roles) | ✓ | — | — | — |

*(Note: `STATS_KEY` retains headless access only to existing `/stats`, `/stats/redis`, `/timeSeries`, and `/api/admin/feedback*` routes for backward compatibility; it cannot mutate `access:manage`, `users:write`, or `subscriptions:write`.)*

## Milestones & Verification
1. **DB Migration (`sql/migrations/20261231_admin_panel_foundation.sql` + rolled-back dry run):** `public.admin_members` + `public.admin_audit_logs` (immutable trigger blocking `UPDATE`/`DELETE`, RLS enabled, 0 client grants, indexes).
2. **Backend (`server/utils/adminAuth.ts`, `server/routes/adminRouter.ts`, minimal `server/config.ts` & `server/server.ts` wiring):** Strict validation, RBAC middleware, immutable audit writes, CORS `ADMIN_ORIGINS`, Origin defense-in-depth.
3. **Independent Frontend (`admin/`):** Own `package.json`, lockfile, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.env.example`, zero imports from root `src/`. All 10 screens with real API data and loading/empty/error/success/permission-denied states.
4. **Verification:** `server/routes/adminRouter.test.ts` (RBAC, IDOR, last-super-admin, Origin check, immutability), existing server regressions (`test:operator-router`, `test:url-security`, `test:auth-matrix`, `test:config`, `typecheckServer`), `admin/` `tsc --noEmit` + `vite build`, and live DB rolled-back dry run.
