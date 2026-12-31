# 03 — Admin Panel Architecture

## 1. Isolation Principles

| Boundary | Enforcement |
| --- | --- |
| Source code | All admin frontend files live under `admin/src/`; zero imports from `../src` (enforced by static test in `server/routes/adminRouter.test.ts`) |
| Dependencies | Independent `admin/package.json` & `admin/package-lock.json` (`86` packages, `0` vulns) |
| Build & TypeScript | Independent `admin/tsconfig.json`, `admin/vite.config.ts` (dev port `5174`, preview `4174`), output `admin/dist/` (gitignored) |
| Deployment | Independent `admin/vercel.json` targeting a dedicated Vercel project & domain (e.g., `admin.cowatch.grkone.in`) |
| Environment | Independent `admin/.env` (gitignored) & `admin/.env.example`; zero service-role keys, DB URLs, or backend secrets |
| Browser storage | Dedicated auth storage key (`cowatch-admin-auth`) — separate from customer app |
| Backend auth | Dedicated RBAC middleware (`server/utils/adminAuth.ts`) checking active `public.admin_members` row on every request |

## 2. Directory Structure (`admin/`)

```text
admin/
├── docs/                         # Admin Panel documentation (this folder)
├── src/
│   ├── components/
│   │   ├── Layout.tsx            # Sidebar nav (permission-filtered) + principal card + sign out
│   │   └── Ui.tsx                # Shared badges, modal, pagination, empty/error/permission notices
│   ├── context/
│   │   └── AuthContext.tsx       # Auth lifecycle, /api/admin/me principal, hasPermission()
│   ├── lib/
│   │   ├── api.ts                # Typed Bearer fetch wrapper + AdminApiError
│   │   └── supabase.ts           # Auth-only Supabase wrapper (no DB/RPC/Storage exposed)
│   ├── pages/                    # 10 domain views + LoginPage
│   ├── App.tsx                   # Route guards (<Protected perm="..." />)
│   ├── main.tsx                  # BrowserRouter entry
│   ├── styles.css                # Dark-mode CSS custom properties & layout styles
│   └── types.ts                  # Shared API response & domain TypeScript interfaces
├── .env.example
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── vercel.json
└── vite.config.ts
```

## 3. Request & Authorization Flow

```text
Admin Browser
  │  1. Sign in via Supabase Auth (current) [or /api/auth/login aud:"admin" — Proposed]
  │  2. Attach Authorization: Bearer <JWT>
  ▼
Express 5 (server/server.ts)
  │  3. CORS allowlist check (config.ADMIN_ORIGINS merged into getCorsOptions())
  │  4. Origin defense-in-depth on mutating methods (POST/PUT/PATCH/DELETE)
  ▼
createAdminPermissionMiddleware(perm)  [server/utils/adminAuth.ts]
  │  5. Verify JWT signature & confirmed email (rejects query tokens / cookies)
  │  6. Query public.admin_members WHERE user_id = $1 AND revoked_at IS NULL
  │  7. Verify ROLE_PERMISSIONS[role].includes(perm) (never trusts user_metadata)
  ▼
adminRouter handler / operatorRouter handler
  │  8. Validate inputs (UUID, enum, pagination bounds, required reason)
  │  9. Execute authoritative PostgreSQL / in-memory Room / email-service operation
  │ 10. Append immutable row to public.admin_audit_logs (for every mutation)
  ▼
JSON Response (structured errors with explicit HTTP status)
```

## 4. Environment Configuration

| Variable | Location | Purpose | Status |
| --- | --- | --- | --- |
| `ADMIN_ORIGINS` | `server/.env` / API host | Comma-separated allowed admin origins (e.g., `https://admin.cowatch.grkone.in`) | **[Implemented — Pending Deploy]** |
| `VITE_SUPABASE_URL` | `admin/.env` / Vercel | Supabase Auth project URL | **[Implemented — Pending Deploy]** (removed after `app_auth` cutover) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `admin/.env` / Vercel | Public publishable/anon key for Auth only | **[Implemented — Pending Deploy]** (removed after `app_auth` cutover) |
| `VITE_API_URL` | `admin/.env` / Vercel | Express API base URL (`https://api.cowatch.grkone.in`) | **[Implemented — Pending Deploy]** |

## 5. Planned Auth Evolution (`app_auth`) **[Planned / Proposed]**

When the custom auth migration (`docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md`) is approved and executed:
- `admin/src/lib/supabase.ts` is replaced by `admin/src/lib/auth.ts` calling Express `/api/auth/login` (`audience: "admin"`), `/api/auth/refresh` (`HttpOnly` cookie `cw_admin_rt`), and `/api/auth/logout`.
- `@supabase/supabase-js` and `VITE_SUPABASE_*` are removed entirely from `admin/`.
- Access tokens remain in memory only; session revocation is immediate (zero 15s cache window).
- `public.admin_members` RBAC and `public.admin_audit_logs` immutability stay unchanged, with FKs repointed from `auth.users(id)` to `app_auth.users(id)`.

## 6. Deployment Security Headers (`admin/vercel.json`)

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `X-Robots-Tag: noindex, nofollow`
- SPA rewrite: `/(.*) → /index.html`

## 7. Key Architectural Decisions

1. **Reuse Express backend vs separate admin API:** Reuses existing `rooms` in-memory map, PostgreSQL pool, Redis clients, and email gateway — avoids distributed split-brain state for live rooms.
2. **Database RBAC vs JWT `app_metadata`:** `public.admin_members` gives immediate role changes and revocation without waiting for token expiry or manual Auth metadata sync.
3. **Hard DB immutability for audit logs:** Even a compromised `service_role` query cannot `UPDATE`, `DELETE`, or `TRUNCATE` `public.admin_audit_logs`.
4. **No shared component package:** Copying a tiny `Ui.tsx` (`76` lines) avoids monorepo workspace coupling and keeps `admin/` deployable as a standalone root directory.
