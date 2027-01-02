# CoWatch Platform Admin Panel — Documentation

This directory is the single source of truth for the independent **CoWatch Platform Admin Panel** (`admin/`). All Admin Panel documentation is maintained here rather than inside the root `docs/` directory or `admin/src/`.

> **Historical note:** An earlier engineering plan exists at `docs/superpowers/plans/2026-12-31-admin-panel-plan.md` and is retained untouched per repository policy (no file deletion). Active Admin Panel documentation lives exclusively under `admin/docs/`.

## Execution Workflow

```text
Repository Inspection → Documentation → Review and Approval → Individual Screen Mockups → Implementation → Testing → Release
```

**Current gate:** Documentation baseline complete — awaiting review and approval before individual screen mockups or further changes.

## Status Legend

Every capability across these documents is labeled against verified source code and live database state (`ymsgibplkzuxicwfhefw`, PostgreSQL 17.12):

| Tag | Meaning |
| --- | --- |
| **[Live / Verified]** | Present in live PostgreSQL / production runtime and verified with evidence |
| **[Implemented — Pending Deploy]** | Present in `main` (`3acdc30d`) and tested locally; awaits `ADMIN_ORIGINS` env update and `admin/` Vercel deployment |
| **[Planned / Proposed]** | Designed or requested, not yet built or applied |

## Document Index

| File | Purpose |
| --- | --- |
| [01-product-requirements.md](./01-product-requirements.md) | Goals, non-goals, personas, roles, and functional/non-functional requirements |
| [02-existing-architecture.md](./02-existing-architecture.md) | Inspected CoWatch customer app, Express 5 API, PostgreSQL schema, Redis, email service, and auth coupling |
| [03-admin-architecture.md](./03-admin-architecture.md) | Isolation boundaries, standalone `admin/` topology, deployment model, and proposed `app_auth` decoupling |
| [04-feature-specifications.md](./04-feature-specifications.md) | Detailed specifications across all 10 admin domains, distinguishing existing vs required vs proposed |
| [05-api-contracts.md](./05-api-contracts.md) | Complete verified `/api/admin/*` and reused operator endpoints, permissions, payloads, and errors |
| [06-database-and-security.md](./06-database-and-security.md) | Live `public` tables, `admin_members`, immutable `admin_audit_logs`, RBAC matrix, RLS, and threat controls |
| [07-ui-ux-specification.md](./07-ui-ux-specification.md) | Information architecture, layout shell, design tokens, states, accessibility, and screen inventory for mockups |
| [08-testing-and-release.md](./08-testing-and-release.md) | Automated verification evidence, gaps, env vars, deployment checklist, rollback, and CI roadmap |

## Verified Snapshot (2027-01-02)

- **Production DB:** `ymsgibplkzuxicwfhefw` (PostgreSQL 17.12, `app_auth` custom auth live, RLS enabled on `public` tables)
- **Live deployment:** `admin/` deployed independently to Vercel (`admin.cowatch.grkone.in`) with path-scoped builds (`admin/vercel.json`) and CDN `no-store` headers on `/version.json`
- **Admin foundation migration:** `20261231_admin_panel_foundation` **[Live / Verified]**
- **Seeded `super_admin`:** `katamganesh61@gmail.com` (`0852a8ca-bb53-4870-abd6-d5f368259e4f`) **[Live / Verified]**
- **Settings isolation:** Super-admin **Platform Settings** (`/settings`, `/api/admin/settings`, `access:manage` under `More`) isolated from personal **Account Settings** (`/account`, `/api/admin/account/settings`, Profile menu only) **[Live / Verified]**
- **Health & Redis topology:** Supports consolidated 2-Redis mode (`Core+Security`, `Edge+Metrics`) and 3/4-Redis mode with live deduplicated `PING` latency probes, real container CPU/memory/heap readings, and Redis-persisted 24h API traffic/latency charts **[Implemented]**
- **UI & accessibility:** Per-section mobile/tablet layouts (2×2 KPI grids, snap-scroll KPI rails, mobile bottom sheets, omitted decorative auth hero blocks), GSAP-animated loading skeletons (`useSkeletonPulse` + `PageSkeleton`), `inert`/focus-trap/scroll-lock overlay isolation, and stabilized `AdminUpdateIndicator` polling **[Implemented]**
- **Verification:** `admin` build + component tests (`25/25`) and `server` build + `adminRouter.test.ts` (`45/45`) passing locally.
