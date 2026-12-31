# CoWatch Admin — Authentication & Authorization Architecture

## 1. Verified Live Contract (`server/utils/adminAuth.ts` + `public.admin_members`)

**Every authorization decision is enforced server-side.** Frontend route guards and `<PermissionGate>` are presentation-only.

- **Identity provider (live):** Supabase Auth — `Authorization: Bearer <JWT>` header only (cookies and query-string tokens rejected).
- **Authoritative membership table (live on `ymsgibplkzuxicwfhefw`):** `public.admin_members`
  - RLS enabled; zero `anon` / `authenticated` privileges.
  - Current `CHECK` constraint: `role IN ('super_admin', 'moderator', 'support', 'analyst')`.
  - Current live seed: `katamganesh61@gmail.com` (`0852a8ca-bb53-4870-abd6-d5f368259e4f`) as active `super_admin` (`revoked_at IS NULL`).
- **Live immutable audit log:** `public.admin_audit_logs`
  - RLS enabled; `UPDATE`, `DELETE`, `TRUNCATE` revoked from `service_role` + `BEFORE UPDATE OR DELETE` trigger (`trg_admin_audit_logs_immutable`).
  - Current live rows: `1` (`admin.bootstrap_granted`).
- **CSRF defense:** Mutating requests carrying an `Origin` header must match `config.ADMIN_ORIGINS` + allowed origins (`403` otherwise).
- **Live backend endpoint:** `GET /api/admin/me` returns `{ userId, email, displayName, role, permissions }` from `public.admin_members` (never from JWT `user_metadata`).
- **Client wrapper (`admin/src/lib/supabase.ts`):** Auth-only (`rawClient.auth`) — zero DB, RPC, or Storage methods exposed in browser; dedicated `storageKey: "cowatch-admin-auth"`.

## 2. Foundation Integration (`admin/src/`)
- `AuthContext.tsx` verifies every session against `GET /api/admin/me`:
  - `200` → sets `principal` & loads permission-filtered nav.
  - `403` → sets `isDenied` and renders dedicated `Access Denied` screen with `Sign Out`.
  - `401` → clears session and returns to `LoginPage`.
- `admin/src/lib/permissions.ts` consumes the **exact backend permission array** to build the 6-item horizontal nav (`buildAdminNavEntries`) and quick-navigation list (`buildSearchDestinations`).
- `admin/src/pages/LoginPage.tsx` uses real Supabase Auth sign-in, inline validation, missing-env alert, and Light/Dark toggle.
- Logout uses a custom `ConfirmationDialog` (no native `window.confirm`).

## 3. Documented Gaps vs Target 5-Role Model & Custom Auth

| Area | Current Live Reality | Target Model (`role-permission-matrix.md`) | Action Required (When Approved) |
| --- | --- | --- | --- |
| Role taxonomy | 4 roles: `super_admin`, `moderator`, `support`, `analyst` | 5 roles: `platform_owner`, `super_admin`, `admin`, `moderator`, `read_only` | Forward SQL migration updating `admin_members_role_check`, promoting owner, mapping `analyst` → `read_only`, retiring/mapping `support` |
| Permission keys | 16 colon keys (`users:read`, `users:write`, `rooms:moderate`, `access:manage`, etc.) | 23 dot keys (`users.read`, `users.restrict`, `users.suspend`, `users.restore`, `roles.manage`, `security.manage`, etc.) | Update `ROLE_PERMISSIONS`, route middleware, `admin/src/lib/permissions.ts`, tests |
| Fine-grained rank guards | Self-suspend (`400`), mod→`super_admin` (`403`), last `super_admin` (`409`) | Admin-vs-admin block, mod cannot restore security-suspended user, only `platform_owner` manages `super_admin` | Extend server guards in `adminRouter.ts` |
| Admin kick participant | Host-only in customer app | `rooms.participants.remove` | Add authorized admin kick endpoint |
| Auth provider | Supabase Auth (`15s` token cache window) | Optional move to non-exposed `app_auth` schema (`docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md`) | Separate approved migration + `server/auth/` implementation |
| MFA / Forgot / Reset / Sessions | Not implemented in custom API | `AUTH-002..005`, `SET-004..006` | Lands with `app_auth` if approved |

## 4. Security Checklist
- [x] Zero service-role keys, DB URLs, or backend secrets in `admin/` or `admin/.env`.
- [x] Bearer header only; zero query tokens or cookies.
- [x] `admin_members` checked on every backend request; `user_metadata` ignored.
- [x] Audit log immutability enforced at both grant and trigger layers.
- [x] Zero native browser dialogs (`alert`/`confirm`/`prompt`).
- [ ] Configure `ADMIN_ORIGINS` on production API host before deployment.
