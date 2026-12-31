# 02 — Existing CoWatch Architecture (Inspected Baseline)

This document summarizes the **actual** CoWatch repository and live production environment inspected directly from source code and PostgreSQL 17.12 (`ymsgibplkzuxicwfhefw`).

## 1. Repository Layout (Actual vs Conceptual)

The customer frontend lives at the **repository root** (`src/`, `package.json`, `vite.config.ts`), not under `web/`. Keeping it at root preserves existing Vercel builds, CI workflows, and the no-delete repository rule.

```text
CoWatch_watchparty/
├── src/                  # Customer React 18 / Vite 7 SPA (root package.json)
├── server/               # Express 5 + Socket.IO 4 backend (server/package.json)
├── email-service/        # Standalone ZeptoMail delivery worker & API (email-service/package.json)
├── admin/                # Independent Admin Panel SPA (admin/package.json)
│   └── docs/             # All Admin Panel documentation (this directory)
├── sql/                  # Canonical schema.sql + timestamped migrations
├── docs/                 # Historical root plans (retained untouched)
└── .github/workflows/    # CI build/audit workflows
```

## 2. Runtime Architecture

```text
Customer Browser (cowatch.*) ──► Express 5 API + Socket.IO ──► PostgreSQL 17.12 (Supabase)
                                      │        │
                                      │        ├──► Redis (core, edge, metrics)
                                      │        ├──► Supabase Storage (app, avatars, room_covers)
                                      │        └──► email-service (ZeptoMail SMTP/API)
Admin Browser (admin.*) ──────► /api/admin/* (same Express 5 API)
```

## 3. Existing Backend Subsystems (`server/`)

- **Framework:** Express 5, TypeScript, Socket.IO 4, `pg`, `ioredis`, `@supabase/supabase-js`.
- **Entry & wiring:** `server/server.ts` mounts modular routers (`roomConfigRouter`, `roomLifecycleRouter`, `roomAdmissionRouter`, `roomDiscoveryRouter`, `roomOwnerInspectionRouter`, `storageRouter`, `feedbackRouter`, `operatorRouter`, `authAccountRouter`, `accountTeardownRouter`, `emailServiceRouter`, `internalOperationsRouter`, `mediaProxyRouter`, `mediaMetadataRouter`, `iceServersRouter`, `publicUtilityRouter`, and now `adminRouter`).
- **Room authority:** Live room state held in `rooms: Map<string, Room>` with authoritative PostgreSQL persistence (`rooms`, `room_admissions`, `room_bans`, `room_invitations`, `room_messages`, `room_lifecycle_events`, `room_quota_events`).
- **Existing operator endpoints (`server/routes/operatorRouter.ts`):**
  - `GET /stats`, `GET /stats/redis`, `GET /timeSeries` (header-only `x-operator-key` / `x-stats-key` or admin Bearer JWT — query keys strictly rejected).
  - `GET /api/admin/feedback`, `PATCH /api/admin/feedback/:id/status`, `GET /api/admin/feedback/metrics` (optimistic concurrency, status state machine).
  - `server/utils/operatorAuth.ts` honors `STATS_KEY`, `app_metadata.role === 'admin'`, `app_metadata.is_admin === true`, and active `public.admin_members` rows.
- **Email subsystem:** `server/notifications/` manages `notifications`, `notification_preferences`, `email_outbox`, `email_delivery_suppressions`, and `emailServiceGateway.ts`. Delivery is executed by standalone `email-service/` (ZeptoMail verified on all 4 templates & 8 sender identities).

## 4. Existing Database State (`ymsgibplkzuxicwfhefw` — PostgreSQL 17.12)

- **26 `public` tables, RLS enabled on `26/26`:**
  - *Core rooms & identity:* `profiles`, `rooms`, `room_admissions`, `room_bans`, `room_invitations`, `room_lifecycle_events`, `room_media_sessions`, `room_messages`, `room_quota_events`, `room_migration_checkpoint`, `active_user`.
  - *Entitlements:* `subscription_plans` (`free`: 10 total / 5 watch / 3 permanent / 4 capacity / 4h; `premium`: 20 total / 20 watch / 10 permanent / 25 capacity / 24h), `account_room_limits`, `account_room_usage`.
  - *Moderation & comms:* `abuse_reports`, `feedback`, `announcements`, `notifications`, `notification_preferences`, `notification_type_registry`.
  - *Email & rate limiting:* `email_outbox` (26 cols), `email_delivery_suppressions`, `webhook_events`, `durable_rate_limits`.
  - *Admin foundation **[Live / Verified]**:* `admin_members` (1 active `super_admin`), `admin_audit_logs` (1 bootstrap row).
- **Scheduled `pg_cron` jobs:**
  - `#1` `delete-unconfirmed-users-hourly` (`0 * * * *`) — calls `delete_unconfirmed_users()`.
  - `#3` `purge-expired-invitations-daily` (`15 3 * * *`) — calls `public.purge_expired_invitations(30, 500)`.
  - `#4` `purge-old-room-quota-events-daily` (`30 3 * * *`) — calls `public.purge_old_room_quota_events(30, 1000)`.
- **Triggers on `auth.users`:** `on_auth_user_created` (`handle_new_user`), `trg_check_user_email_domain` (`check_user_email_domain`).

## 5. Existing Auth & Storage Coupling

- **Supabase Auth (current **[Live / Verified]**):**
  - `13` total confirmed users (`5` email/password, `12` Google OAuth; `4` linked both).
  - `10` public FKs point to `auth.users(id)` across `profiles`, `abuse_reports`, `admin_audit_logs`, `admin_members`, `feedback`.
  - `11` public RLS policies reference `auth.uid()` (unused by frontend due to zero-client-database architecture, enforced by `src/utils/zeroClientDatabase.test.ts`).
  - Central backend verifier: `server/utils/supabase.ts` (`15s` token validation cache).
- **Supabase Storage:** 3 public buckets — `app` (5 MiB), `avatars` (1 MiB), `room_covers` (1 MiB); `6` `storage.objects` policies use `auth.uid()`. Backend `storageRouter.ts` issues signed upload URLs.
- **Note on planned decoupling:** Moving auth off Supabase into a non-exposed `app_auth` schema is documented separately in `docs/superpowers/plans/2027-01-01-custom-auth-migration-plan.md` **[Planned / Proposed]**.

## 6. Known Operational Constraints

- **TURN relay:** Currently unset in local/CI (`STUN-only` warning logged on startup).
- **ZeptoMail webhooks:** Bounce tracking explicitly disabled (`ZEPTOMAIL_WEBHOOK_SECRET` empty).
- **Zero billing layer:** `subscription_plans` and `account_room_limits` govern entitlements only; no payment processor exists.
- **Zero customer-facing DB calls:** Clients never hold DB credentials or call PostgREST directly.
