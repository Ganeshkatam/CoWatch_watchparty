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

## Verified Baseline Snapshot (2027-01-01)

- **Repository commit:** `3acdc30d` (`main`, pushed to `origin/main`)
- **Production DB:** `ymsgibplkzuxicwfhefw` (PostgreSQL 17.12, `26` `public` tables, RLS enabled on `26/26`)
- **Admin foundation migration:** `20261231_admin_panel_foundation` **[Live / Verified]**
- **Seeded `super_admin`:** `katamganesh61@gmail.com` (`0852a8ca-bb53-4870-abd6-d5f368259e4f`) **[Live / Verified]** (`admin_members = 1`, `admin_audit_logs = 1`)
- **Frontend build & audit:** `admin/` builds cleanly (`1,698` modules), `0` npm vulnerabilities (`react-router-dom@^7.18.8`) **[Implemented — Pending Deploy]**
- **Pending deployment:** Set `ADMIN_ORIGINS` on backend and deploy `admin/` to its dedicated Vercel project/domain.
- **Pending architectural change:** Move authentication off Supabase Auth into non-exposed `app_auth` schema (`docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md`) **[Planned / Proposed]**.
