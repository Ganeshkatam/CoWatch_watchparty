# 08 — Testing and Release

## 1. Automated Verification Evidence (Executed 2026-12-31 on `3acdc30d`)

| Check | Command | Result |
| --- | --- | --- |
| Admin dependency audit | `npm --prefix admin audit --audit-level=moderate` | **Pass — `0` vulnerabilities** (`86` packages; `react-router-dom@^7.18.8`) |
| Admin production build | `npm --prefix admin run build` (`tsc --noEmit && vite build`) | **Pass** (`1,698` modules, `dist/assets/index-CoOmXiKH.js` `479.69 kB`, `3.09s`) |
| Admin router & RBAC suite | `npx tsx server/routes/adminRouter.test.ts` | **22 passed, 0 failed** (incl. static `admin/` isolation scan: 21 files, 0 customer imports, 0 native dialogs) |
| Operator router suite | `npm run test:operator-router` | **21 passed, 0 failed** |
| URL-driven security suite | `npm run test:url-security` | **Pass** (all invariants & header-only credentials) |
| Auth matrix suite | `npm run test:auth-matrix` | **Pass** (`4/4` cases, clean exit) |
| Config tests | `npm run test:config` | **Pass** |
| Server TypeScript check | `npm run typecheckServer` | **Pass** (`exit 0`) |
| Live DB migration dry run & apply | `20261231_admin_panel_foundation` on `ymsgibplkzuxicwfhefw` | **Pass** (`rls_ok=2`, zero `anon`/`authenticated` grants, `al_sr_upd/del/trunc=false`, trigger enabled, `0` unindexed FKs) |
| Live `super_admin` bootstrap | `public.admin_members` + `public.admin_audit_logs` | **Verified** (`katamganesh61@gmail.com` active `super_admin`, `1` audit row) |

## 2. Current Verification Gaps (Not Yet Certified)

- **Deployed end-to-end runtime:** `ADMIN_ORIGINS` is not yet configured on the hosted API server, and `admin/` is not yet deployed to its Vercel project/domain.
- **Browser E2E tests:** No Playwright/automated browser suite runs against the live `admin/` UI yet (sign-in, tab switching, modals, error states).
- **CI integration:** `.github/workflows/nodejs.yml` does not yet run `npm --prefix admin ci`, `npm --prefix admin run build`, `npm --prefix admin audit`, or `npx tsx server/routes/adminRouter.test.ts`.
- **Non-`super_admin` live walkthrough:** `moderator`, `support`, and `analyst` accounts have been tested in unit/integration tests but not yet exercised interactively in a live browser.
- **Zero-row live tables:** `abuse_reports`, `feedback`, `announcements`, `email_outbox`, and `email_delivery_suppressions` need controlled smoke tests with a test account/room.

## 3. Release Checklist (Initial Deployment)

1. **Documentation & Mockup Approval**
   - [ ] Owner approves `admin/docs/` suite (this gate).
   - [ ] Individual screen mockups reviewed and approved.
   - [ ] Any approved UI refinements implemented and re-verified (`build` + `audit` + tests).
2. **Backend Configuration**
   - [ ] Set `ADMIN_ORIGINS=https://admin.cowatch.grkone.in` (comma-separated if multiple) on production API host.
   - [ ] Restart / redeploy Express API server.
   - [ ] Verify `GET https://api.cowatch.grkone.in/api/admin/me` without token returns `401`.
3. **Standalone Vercel Project (`admin/`)**
   - [ ] Create new Vercel project with **Root Directory = `admin`**.
   - [ ] Configure env vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_URL=https://api.cowatch.grkone.in`.
   - [ ] Attach custom domain (e.g., `admin.cowatch.grkone.in`).
   - [ ] Verify security headers (`X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`).
4. **Post-Deploy Live Smoke Tests**
   - [ ] Sign in as `katamganesh61@gmail.com` → verify `/api/admin/me` returns `super_admin`.
   - [ ] Verify non-admin customer account sees `Access Denied` (`403`) and cannot call `/api/admin/*`.
   - [ ] Verify disallowed `Origin` mutation is rejected (`403`).
   - [ ] Verify all 10 pages load real data with zero console/network errors.
   - [ ] Create & delete a harmless test announcement and verify both actions appear in `/audit-logs`.
   - [ ] Verify `GET /api/admin/system/health` accurately reports DB, Redis, `email-service`, `pg_cron`, and TURN status.
5. **CI Hardening (Recommended Follow-Up)**
   - [ ] Add `admin` install, audit (`--audit-level=high`), build, and `adminRouter.test.ts` to `.github/workflows/nodejs.yml`.

## 4. Rollback Plan

- **Frontend:** Roll back the `admin/` Vercel deployment to the previous deployment (zero impact on customer app).
- **Backend access kill-switch:** Remove/clear `ADMIN_ORIGINS` on API host or revoke rows in `public.admin_members` (`SET revoked_at = clock_timestamp()`).
- **Database:** `public.admin_members` and `public.admin_audit_logs` are strictly additive and isolated — rolling back the admin app never affects customer tables, rooms, or users. Do **not** drop `public.admin_audit_logs` if audit history must be preserved for compliance.
