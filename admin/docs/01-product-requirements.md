# 01 — Product Requirements

## 1. Purpose

The **CoWatch Platform Admin Panel** is an internal operations console for managing users, active watch rooms, moderation queues, subscription entitlements, platform announcements, email delivery operations, system health, audit logs, and administrator RBAC—running as a **completely independent web application** on a dedicated domain (`admin.*`) backed by the existing CoWatch Express API and Supabase PostgreSQL database.

## 2. Goals

1. **Strict isolation from the customer app:** Separate `package.json`, lockfile, build, routing, deployment domain, env vars, and zero shared frontend code or dependencies with root `src/`.
2. **Zero new backend infrastructure:** Reuse existing Express 5 (`server/`), PostgreSQL 17.12, Redis, and standalone `email-service` (ZeptoMail).
3. **Real data only:** Every metric, list, chart, and action reads/writes authoritative backend state—zero mock arrays, fabricated stats, or UI-only shells.
4. **Least-privilege security:** Server-enforced RBAC backed by `public.admin_members` with an immutable audit trail (`public.admin_audit_logs`) for every privileged action.
5. **Actionable operational clarity:** Clear loading, empty, error, success, and permission-denied states across all 10 domains.

## 3. Non-Goals (Explicitly Out of Scope)

- **Billing, payments, and checkout:** CoWatch has no Stripe/Razorpay integration. Subscription administration covers plans, entitlements, and account overrides only—not invoices, refunds, or card handling.
- **Rebuilding the backend or database:** No separate admin backend service, separate database, or separate Redis cluster.
- **Customer app redesign:** Do not modify customer-facing UX or relocate root `src/` to `web/` (kept at root to preserve existing Vercel/CI configs and repo no-delete policy).
- **Direct browser-to-database access:** No PostgREST table calls, RPC calls, or service-role keys in the browser.
- **Bounce webhook tracking:** Explicitly deferred by the owner (`ZEPTOMAIL_WEBHOOK_SECRET` unset).
- **Customer self-service features:** Invitations, playback, chat, and local P2P media stay exclusively in the customer app.

## 4. Administrator Personas & Roles

Roles are stored authoritatively in `public.admin_members` (never read from client-writable JWT claims):

| Role | Typical Persona | Scope |
| --- | --- | --- |
| `super_admin` | Platform owner / founder | Full access to all 10 domains including RBAC management (`access:manage`) and system health |
| `moderator` | Trust & safety lead | Overview, users (read/write), rooms (read/moderate), moderation (read/write), announcements (read), audit logs (read) |
| `support` | Customer support | Overview, users (read), rooms (read), moderation (read/write), subscriptions (read), announcements (read), emails (read/write) |
| `analyst` | Ops / product analyst | Read-only across overview, users, rooms, moderation, subscriptions, announcements, emails, system health, audit logs |

## 5. Functional Requirements Summary

| # | Domain | Core Requirements | Current Status |
| --- | --- | --- | --- |
| 1 | Overview | Live user/room/report/feedback/email KPIs and health summary | **[Implemented — Pending Deploy]** |
| 2 | User Management | Search/filter users, inspect account/profile/verification/room usage, toggle room creation access, suspend/unsuspend | **[Implemented — Pending Deploy]** (detail drill-down modal **[Planned / Proposed]**) |
| 3 | Room Management | Inspect active/all rooms, owner, occupancy, status, lock/chat controls, force-end active room | **[Implemented — Pending Deploy]** (detail drill-down modal **[Planned / Proposed]**) |
| 4 | Moderation | Abuse reports queue + resolution, feedback triage (reusing `/api/admin/feedback*`), active room bans + unban | **[Implemented — Pending Deploy]** |
| 5 | Subscriptions | View `free`/`premium` plans & entitlements, inspect account limits/usage, apply plan/quota overrides | **[Implemented — Pending Deploy]** (full override UI inputs **[Planned / Proposed]**) |
| 6 | Notifications | Platform announcements CRUD and targeted/broadcast in-app notifications | **[Implemented — Pending Deploy]** |
| 7 | Email Operations | Outbox summary, job inspection, failed-job retry, suppression list view & removal | **[Implemented — Pending Deploy]** |
| 8 | System Operations | Live health for API, PostgreSQL, Redis, email-service `/healthz`, TURN config, `pg_cron` jobs | **[Implemented — Pending Deploy]** |
| 9 | Audit Logs | Searchable, read-only immutable trail of actor, role, action, target, before/after state, reason, IP, timestamp | **[Implemented — Pending Deploy]** |
| 10 | Admin Access Control | List, grant, change role, and revoke `admin_members`; prevent self-lockout and last-`super_admin` removal | **[Implemented — Pending Deploy]** |

## 6. Non-Functional Requirements

- **Security:** Bearer JWT only (no query tokens), server-side RBAC, CSRF Origin defense-in-depth on mutations, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, zero secrets in client bundles.
- **Auditability:** Every mutating admin action writes an append-only record to `public.admin_audit_logs`; database rejects `UPDATE`/`DELETE`/`TRUNCATE` even for `service_role`.
- **Reliability:** Graceful handling of disconnected Redis, unconfigured TURN, or unreachable `email-service` without crashing Overview or System Health.
- **Safety UX:** No native browser dialogs (`window.alert`, `window.confirm`, `window.prompt`); explicit confirmation modals and inline error feedback for destructive actions.
- **Accessibility & Responsiveness:** Keyboard-navigable forms/modals, readable contrast on dark theme, usable on desktop (`1280px+`) and narrow laptop/tablet viewports.
- **Performance:** Paginated server queries (never unbounded table dumps), indexed lookups on `admin_audit_logs` and `admin_members`.
