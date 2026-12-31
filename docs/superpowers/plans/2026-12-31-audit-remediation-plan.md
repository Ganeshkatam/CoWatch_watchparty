# CoWatch Full-Stack Audit Remediation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve every P0/P1/P2 code, security, database, contract, and test finding uncovered in the December 31, 2026 full-stack and live PostgreSQL 17.12 (`ymsgibplkzuxicwfhefw`) audit without breaking existing contracts or pushing commits remotely.

**Architecture:** Remediation is grouped into four independent tracks ordered by blast radius: (1) P0 security holes, dependency CVEs, and broken core runtime paths; (2) live PostgreSQL forward migrations and RPC/RLS/index fixes; (3) P1 frontend/backend contract alignment and incomplete user flows; (4) P2 test suite repair, cleanup, and documentation reconciliation. Each task is self-contained with explicit verification and a local-only commit checkpoint.

**Tech Stack:** React 18, Vite 7, Mantine 8, TypeScript 5.9, Node.js 24, Express 5, Socket.IO 4.8, PostgreSQL 17.12 (Supabase), Redis (`ioredis`), standalone `email-service` (ZeptoMail).

**Spec:** Based directly on the code audit and live database inspection of `ymsgibplkzuxicwfhefw` completed in this conversation (no separate spec document).

## Global Constraints

- **Never** create TS/JS files to inspect the database — use plain SQL migrations or `psql` only.
- **Never** run `git push` — keep all commits local only.
- **Never** delete existing repository files — repurpose/stub/leave intact instead of `rm` (per `.agents/AGENTS.md`).
- **Never** use `window.confirm`, `window.alert`, or `window.prompt` — use Mantine modals/notifications.
- **Never** expose host-only UI, room credentials, moderation controls, or invite actions to non-hosts or guests (conditional exclusion, plus server-side enforcement).
- **Never** auto-confirm users in the database or bypass email verification.
- **Always** write detailed local commit messages (summary, architectural rationale, key changes, verification notes); auto-commit when a task modifies more than 4 tracked files (excluding `.env`/secrets).
- **Always** use GSAP (`gsap`) if adding any new UI animations, respecting `prefers-reduced-motion: reduce`.
- Do **not** touch unrelated Supabase projects (`REC_NSS`, `theMFC`).

## Review Focus

1. **Non-host author editing/deleting their own chat message while a delegated host tries to edit another user's message:** Verify author self-edit/self-delete succeeds after DB load, and host-edit policy is unambiguous across `roomAuthorization.ts` and `roomModerationCoordinator.ts`.
2. **Account deletion retry when a room exists in DB and `link_account` does not exist:** Verify `DELETE /deleteAccount` and `POST /api/account/delete` both complete idempotently without HTTP 500.
3. **Clearing `coverPhoto` or `roomDescription` on a room in Edit Room:** Verify passing `coverPhoto: null` / `roomDescription: ""` persists `NULL` in PostgreSQL rather than silently preserving the old value.
4. **Reverse-proxy loopback requests when `INTERNAL_API_SECRET` is unset in `NODE_ENV=production`:** Verify `/internal/health/*` fails closed with `503` even from `127.0.0.1`.
5. **Malicious Reddit URLs (`https://www.reddit.com.evil.com/...`, `https://www.reddit.com@evil.com/...`) and unauthenticated `/youtube`, `/proxy/*splat`, `/api/media/ice-servers` requests:** Verify all are rejected with `400`/`401`/`403` before any outbound network fetch or TURN credential issuance.

---

## File Structure & Responsibility Map

| Track | Files Modified / Added | Responsibility |
|---|---|---|
| **P0 Dependencies** | `package.json`, `package-lock.json`, `server/package.json`, `server/package-lock.json`, `vite.config.ts`, `.github/workflows/nodejs.yml` | Remediate all 19 root (`3 Critical`, `13 High`, `3 Moderate`) + 2 server prod CVEs, align `body-parser`, restrict `allowedHosts`, make audit CI-blocking |
| **P0 Security Boundaries** | `server/routes/internalOperationsRouter.ts`, `server/room/roomPlaybackCoordinator.ts`, `server/routes/mediaMetadataRouter.ts`, `server/routes/mediaProxyRouter.ts`, `server/routes/iceServersRouter.ts`, `server/utils/ssrfValidator.ts`, `server/utils/roomPasscode.ts`, `server/notifications/webhooks/brevoWebhookAdapter.ts` | Fail-closed internal auth, Reddit SSRF fix, auth+rate limits on YouTube/proxy, room-scoped TURN, dedicated passcode key, agent cleanup, remove query-token webhook auth |
| **P0 Broken Core Logic** | `server/routes/accountTeardownRouter.ts`, `server/room.ts`, `server/roomAuthorization.ts`, `server/room/roomModerationCoordinator.ts`, `server/room/roomLifecycleCoordinator.ts`, `src/components/Modal/InviteModal.tsx`, `server/infrastructure/nginx-shard-routing.conf`, `server/utils/resolveShard.ts` | Remove missing `link_account` query, wrap `socketMiddleware` DB query in `try/catch`, fix DB-first inactivity timeout, fix chat self-edit/delete-own, fix `InviteModal` hook order, fix inverted shard routing |
| **P1 Database Migration** | Create `sql/migrations/20261231_audit_remediation.sql` (+ sync `sql/schema.sql`) | Fix `delete_unconfirmed_users()`, `update_room_metadata_authoritative()` clear flags, Free-tier policy reconciliation, revoke `feedback`/`profiles`/`rooms` anon grants, drop 10 duplicate `storage.objects` policies, add 8 FK indexes, prune expired invitations & document retention |
| **P1 Contracts & Incomplete Flows** | `server/routes/roomConfigRouter.ts`, `server/routes/roomLifecycleRouter.ts`, `server/routes/feedbackRouter.ts`, `server/utils/getStats.ts`, `server/lifecycle/backgroundMaintenance.ts`, `server/notifications/notificationRouter.ts`, `server/utils/supabase.ts`, `server/notifications/webhooks/brevoWebhookAdapter.ts`, `src/components/MyRooms/RoomCard.tsx`, `src/components/UserMenu/UserMenu.tsx`, `src/components/TopBar/RoomHeader.tsx`, `src/components/Notifications/useNotifications.ts`, `src/components/Create/Create.tsx`, `src/components/Join/Join.tsx` | Clear cover/description flags, plan-based `/extendRoom`, UUID checks & durable feedback limiter, fix `getStats.ts`, dedupe `saveRooms` + alias cleanup, fix `notification:read_all`, wire `ReportModal` end-to-end, fix `Join` passcode aliases, fix `invitationId` conflict handling, `getUserByEmail` pagination, webhook `ts` enforcement |
| **P2 Reliability, UI Polish & Docs** | `src/components/Auth/Login.tsx`, `src/components/Auth/Signup.tsx`, `src/components/Settings/SettingsModal.tsx`, `src/components/Profile/Profile.tsx`, `src/components/Debug/Debug.tsx`, `src/components/Support/Support.tsx`, `src/utils/feedbackClient.ts`, `email-service/src/server.ts`, `server/utils/postgres.ts`, `server/auth.authorization.matrix.test.ts`, `.github/workflows/nodejs.yml`, `README.md`, `server/room/roomHostCoordinator.ts`, `server/room/roomLifecycleCoordinator.ts`, `server/utils/youtube.ts` | Safe redirect helper, sync chat sound pref, revoke object URL, fix `Debug.tsx`, fix `app_version`, return HTTP `503` on unconfigured email-service `/healthz`, remove unused `updateObject`/`insertObject` + allowlist `upsertObject`, fix `test:auth-matrix` hang, expand CI, reconcile docs & `Support.tsx`, fix `hostEpoch` in `eventId`, fix `chatinit` ordering, `emitToRoom` broadcast consistency, YouTube scraper timeouts |

> **Open Decision Gate (confirm before Task 5):** Should Free-tier users keep **customizable** room size (`2..4`) and duration (`1..4h`) as currently live in `20261211_room_access_policy_canonical.sql` and `Create.tsx`, **or** revert to **fixed** `4` participants / `4h` as in `20261210_free_tier_fixed_capacity_duration.sql`?

> **Open Decision Gate (confirm before Task 4):** Should **hosts** be permitted to edit **other users'** chat messages (current `roomAuthorization.ts` + SQL behavior), or should edits be **author-only** (as the comment in `roomModerationCoordinator.ts:L318` claims)?

> **Open Decision Gate (confirm before Task 6):** Should we leave **Premium billing/checkout** out of scope (replacing "Upgrade to Premium" `/support` links with accurate "Coming Soon / Contact Support" copy), or create a separate spec/plan for Stripe/Razorpay integration?

---

## Phase 1 — P0 Security, CVEs & Broken Core Runtime

### Task 1: Remediate All 19 Root + 2 Server CVEs, Restrict Vite `allowedHosts` & Gate CI Audits

**Files:**
- Modify: `package.json`, `package-lock.json`, `server/package.json`, `server/package-lock.json`, `vite.config.ts:134`, `.github/workflows/nodejs.yml:27-38`

**Interfaces:**
- Consumes: existing root and `server/` manifests, `vite.config.ts`, CI workflow
- Produces: zero Critical/High advisories where fixes exist (incl. `vite`, `cross-spawn`, `proxy-addr`, `engine.io`, `engine.io-client`, `ws`, `axios`, `compression`, `socket.io-adapter`, `source-map-js`, `basic-ftp`, `node-forge`); aligned `body-parser@^2.4.0`; explicit dev hostnames in `vite.config.ts`; CI fails on Critical/High audit findings.

- [ ] **Step 1: Upgrade vulnerable dependencies safely without breaking major APIs**
  - Run `npm audit fix` (without `--force` first) and address all 19 root advisories (`3 Critical`: `vite`, `cross-spawn`, `proxy-addr`; `13 High`: `axios`, `basic-ftp`, `compression`, `engine.io`, `engine.io-client`, `follow-redirects`, `get-uri`, `js-yaml`, `node-forge`, `pm2`, `socket.io-adapter`, `source-map-js`, `ws`; `3 Moderate`).
  - Move `pm2` and `node-ssh` out of Docker runtime `dependencies` if not imported by `server/server.ts`.
  - Align `server/package.json` `body-parser` from `^1.20.4` to `^2.4.0` and run `npm --prefix server audit fix`.
- [ ] **Step 2: Harden `vite.config.ts` & CI audit step**
  - Replace `allowedHosts: true` in `vite.config.ts:134` with explicit hostnames (`["localhost", "127.0.0.1"]` or env-configured `VITE_DEV_ALLOWED_HOSTS`).
  - Remove `|| true` swallowing in `.github/workflows/nodejs.yml` so `npm audit --audit-level=high` fails CI for root and `server/`.
- [ ] **Step 3: Verify zero regressions & check audit output**
  - Run: `npm audit --audit-level=high; npm --prefix server audit --audit-level=high; npm run build; npm --prefix email-service test`
  - Expected: `build` exits `0`; `email-service` tests `27/27 PASS`; Critical/High fixable advisories resolved (document any unfixable upstream transitive advisory if present).
- [ ] **Step 4: Local commit**
  - Commit updated manifests, lockfiles, `vite.config.ts`, and workflow (do NOT push).

### Task 2: Harden Internal Auth, Reddit SSRF, YouTube, Media Proxy & TURN Endpoints

**Files:**
- Modify: `server/routes/internalOperationsRouter.ts:13-32`
- Modify: `server/room/roomPlaybackCoordinator.ts:140-170`
- Modify: `server/routes/mediaMetadataRouter.ts:40-75`
- Modify: `server/routes/mediaProxyRouter.ts:30-100`
- Modify: `server/routes/iceServersRouter.ts:100-155`
- Modify: `server/utils/ssrfValidator.ts:285-390`
- Modify: `server/utils/roomPasscode.ts:1-25`
- Test: `server/routes/internalOperationsRouter.test.ts`, `server/room/roomPlaybackCoordinator.test.ts`, `server/routes/mediaMetadataRouter.test.ts`, `server/routes/mediaProxyRouter.test.ts`, `server/routes/iceServersRouter.test.ts`, `server/security/ssrfProtection.test.ts`

**Interfaces:**
- Produces:
  - `defaultRequireInternalAuth`: returns `503` when `NODE_ENV === "production"` and `!config.INTERNAL_API_SECRET` (no loopback bypass).
  - `startHosting`: parses Reddit URL via `new URL()`, requires exact hostname in `Set(["reddit.com", "www.reddit.com", "old.reddit.com"])`, fetches via `safeExternalGet(url, { timeoutMs: 5000, maxBytes: 2 * 1024 * 1024 })`.
  - `GET /youtube` and `GET /youtubePlaylist/:playlistId`: require verified Bearer token + rate limit (`checkRateLimit`), return `400` (not `500`) when `q` is missing.
  - `GET /proxy/*splat`: require verified auth (or valid admission token header/query for stream playback) + per-IP/user rate limit; add `agent.destroy()` in `finally` inside `safeExternalGet`.
  - `GET /api/media/ice-servers`: require `X-Room-Id` for TURN relay credentials (reject missing room ID with `400`, or return STUN-only fallback) and verify guest admission token against `[row.roomId, row.joining_id]`.
  - `roomPasscode.ts`: prefer dedicated `PASSCODE_ENCRYPTION_KEY` (falling back to existing secret only with deprecation warning so existing encrypted passcodes stay decryptable).

- [ ] **Step 1: Add failing tests** covering:
  - Loopback request rejected with `503` in production when `INTERNAL_API_SECRET` is empty.
  - `https://www.reddit.com.evil.com/x` and `https://www.reddit.com@evil.com/x` rejected without calling outbound fetch.
  - Missing `q` on `GET /youtube` returns `400`; unauthenticated `/youtube`, `/youtubePlaylist/:id`, `/proxy/*splat` return `401`.
  - `GET /api/media/ice-servers` without `X-Room-Id` refuses TURN credentials; guest token issued for `joining_id` succeeds when `X-Room-Id` is UUID.
- [ ] **Step 2: Run targeted tests to confirm failure**
  - Run: `npm run test:internal-operations-router; npm run test:playback-coordinator; npm run test:media-metadata-router; npm run test:media-proxy-router; npm run test:ice-servers-router`
- [ ] **Step 3: Implement minimal hardening changes** in the 7 server files listed above.
  - Confirm `src/components/TopBar/HeaderSearchBar.tsx` and HLS proxy callers send Bearer token / admission headers to `/youtube` and `/proxy/*splat` (update client callers in the same task so playback/search never breaks!).
- [ ] **Step 4: Re-run tests + `npm run typecheckServer` + `npm run typecheck`**
  - Expected: All pass with `EXIT=0`.
- [ ] **Step 5: Local commit** (detailed message, no push).

### Task 3: Fix Account Deletion (`link_account`), `InviteModal` Hook Crash & Shard Routing

**Files:**
- Modify: `server/routes/accountTeardownRouter.ts:50-105`
- Modify: `server/routes/accountTeardownRouter.test.ts`, `server/routes/authAccountRouter.test.ts`
- Modify: `src/components/Modal/InviteModal.tsx:55-125`
- Modify: `server/infrastructure/nginx-shard-routing.conf:1-59`
- Modify: `server/utils/resolveShard.ts:1-12`
- Modify: `server/infrastructure/shardRoutingTopology.test.ts`

**Interfaces:**
- Produces:
  - `executeAccountTeardown`: removes dead `DELETE FROM link_account WHERE uid = $1` query (live DB confirmed table does not exist).
  - `InviteModal`: moves `useEffect` above `if (!canManageCredentials) return null;` and guards inside the effect.
  - `resolveShard("")`: returns `0` cleanly instead of throwing `TypeError`.
  - `nginx-shard-routing.conf`: aligns ASCII parity map identically with `(charCode % 2) + 1` (even ASCII → `cowatch_shard_1`, odd ASCII → `cowatch_shard_2`) and fixes URI extraction regex for `/watch/<roomId>` and `?roomId=<id>`.

- [ ] **Step 1: Update/add failing tests** in `accountTeardownRouter.test.ts`, `authAccountRouter.test.ts`, and `shardRoutingTopology.test.ts` (asserting `'A'`→shard 2, `'0'`→shard 1, `'1'`→shard 2, `resolveShard("") === 0`, and teardown succeeds without touching `link_account`).
- [ ] **Step 2: Run targeted tests to verify failure**
  - Run: `npm run test:account-teardown-router; npm run test:auth-account-router; npx tsx server/infrastructure/shardRoutingTopology.test.ts`
- [ ] **Step 3: Apply fixes** in `accountTeardownRouter.ts`, `InviteModal.tsx`, `resolveShard.ts`, and `nginx-shard-routing.conf`.
- [ ] **Step 4: Re-run tests + `npm run build`**
  - Expected: All pass with `EXIT=0`.
- [ ] **Step 5: Local commit** (detailed message, no push).

### Task 4: Fix Non-Host Chat Self-Edit / Self-Delete, `socketMiddleware` DB Errors, Inactivity DB-First Transition & Multi-Namespace Broadcasts

**Files:**
- Modify: `server/room.ts:75-80`, `server/room.ts:636-670`, `server/room.ts:1295-1305`, `server/room.ts:1650-1725`, `server/room.ts:1900-1925`
- Modify: `server/roomAuthorization.ts:105-120` (based on Decision Gate 2)
- Modify: `server/room/roomModerationCoordinator.ts:310-345`, `server/room/roomModerationCoordinator.ts:525-540`, `server/room/roomModerationCoordinator.ts:570-655`
- Modify: `server/room/roomLifecycleCoordinator.ts:106-135`
- Modify: `server/room/roomPlaybackCoordinator.ts:300-370`
- Modify: `server/routes/roomLifecycleRouter.ts:205-225`, `server/routes/roomLifecycleRouter.ts:295-330`
- Modify: `src/components/Chat/Chat.tsx:80-90`
- Test: `server/hostPrivilegeSecurity.test.ts`, `server/roomRealtimePhase4.test.ts`, `server/chat/chatPersistenceFailure.test.ts`

**Interfaces:**
- Produces:
  - `Room.socketMiddleware`: wraps initial `postgres.query(...)` in `try/catch`, failing closed via `next(makeHandshakeError("SERVICE_UNAVAILABLE", "Unable to verify room state. Please try again."))` on DB errors.
  - `RoomLifecycleCoordinator.scheduleInactivityTimeoutIfNeeded`: runs `SELECT public.set_room_activity_authoritative($1, 'inactive', NULL)` **first** inside `try/catch`, and only updates in-memory status + emits `ROOM_SESSION_STOPPED` after DB confirms.
  - `Room.editMessage` & `Room.deleteChatMessages`: do **not** call `pureAuthorizeRoomAction` without `target`; delegate target-row loading and authoritative authorization to `roomModerationCoordinator`.
  - `Room.sendRoster`, `roomPlaybackCoordinator` (`play`/`pause`/`seek`), and `roomLifecycleRouter` (`startRoom`/`endRoom`): broadcast via `emitToRoom` across all attached namespaces (`/watch/:uuid`, `/:uuid`, `/:joiningId`).
  - `chatinit` & `ROOM_MESSAGES`: emit non-mutated chronological copy (`[...formattedMessages]`); `Chat.tsx` sorts `handleChatInit` by timestamp.
  - `Room.setParticipantsLock`: pass actor `socket?.uid || this.owner_id` (audited) to `set_room_participants_lock_authoritative`, and emit error if `!postgres`.
  - `roomModerationCoordinator`: store durable `actorSocket.uid || actorSocket.clientId` in `deleted_by`/`banned_by`; await `room_admissions` revocation on kick/ban.

- [ ] **Step 1: Add failing tests** proving:
  - Non-host author can edit and delete their own message (`dbId`), while attempting to edit/delete another user's message returns `FORBIDDEN`.
  - `chatinit` and `ROOM_MESSAGES` arrive in identical chronological order.
  - Play/pause/seek and roster updates reach sockets on both `/watch/:uuid` and `/:joiningId`.
- [ ] **Step 2: Run targeted tests to verify failure**
  - Run: `npm run test:host-privileges; npm run test:realtime-phase4; npm run test:chat-persistence`
- [ ] **Step 3: Apply fixes** across the files above (honoring Decision Gate 2 for host-edit authority).
- [ ] **Step 4: Re-run tests + `npm run typecheckServer` + `npm run typecheck`**
- [ ] **Step 5: Local commit** (detailed message, no push).

---

## Phase 2 — Live Database Remediation Migration

### Task 5: Create & Apply Forward Migration `sql/migrations/20261231_audit_remediation.sql`

**Files:**
- Create: `sql/migrations/20261231_audit_remediation.sql`
- Modify: `sql/schema.sql` (sync canonical tables, RPCs, grants, indexes, policies so bootstrap matches live DB)

**Interfaces:**
- Produces:
  1. Removes `DELETE FROM public.link_account` from `public.delete_unconfirmed_users()`.
  2. Updates `public.update_room_metadata_authoritative` (both `text` and `uuid` overloads) to add `p_clear_cover boolean DEFAULT false` and `p_clear_description boolean DEFAULT false`, preserving `REVOKE ALL FROM PUBLIC, anon, authenticated` + `GRANT EXECUTE TO service_role`.
  3. Reconciles `create_room_authoritative` per Decision Gate 1 (either keep customizable Free tier or restore fixed checks).
  4. Hardens table grants: `REVOKE ALL ON public.feedback FROM anon;`, `REVOKE INSERT, SELECT, UPDATE ON public.profiles FROM anon;`, `REVOKE SELECT ON public.rooms FROM anon;`.
  5. Drops the 10 duplicate legacy `storage.objects` policies on `avatars` and `room_covers`, keeping only `Public Select *` + `Auth Insert/Update/Delete *` (`TO authenticated` with both `USING` and `WITH CHECK`).
  6. Creates 8 missing FK covering indexes (`abuse_reports(resolved_by)`, `account_room_limits(plan_id)`, `feedback(reviewer_id)`, `notifications(type)`, `room_admissions(user_id)`, `room_bans(user_id)`, `room_invitations(accepted_by_user_id)`, `room_messages(user_id)`).
  7. Keeps `public.public_profiles` view explicit; optionally restrict `anon` SELECT if not required by public pages.
  8. Adds `CREATE OR REPLACE FUNCTION public.purge_expired_invitations()` (service_role only) to clean up expired unrevoked invitations.

- [ ] **Step 1: Write `sql/migrations/20261231_audit_remediation.sql`** with idempotent DDL (`IF EXISTS` / `IF NOT EXISTS`) wrapped in a transaction (`BEGIN; ... COMMIT;`).
- [ ] **Step 2: Dry-run validate SQL against live DB inside a rolled-back transaction** via `psql` (`BEGIN; \i ...; ROLLBACK;`) to verify zero syntax/dependency errors before committing to live.
- [ ] **Step 3: Apply migration to live DB (`ymsgibplkzuxicwfhefw`)** after user approval, and sync `sql/schema.sql`.
- [ ] **Step 4: Re-run read-only `psql` verification checks** confirming:
  - 0 references to `link_account` in `pg_proc`
  - 0 duplicate `storage.objects` policies
  - 0 missing FK covering indexes in `public`
  - `anon` has no grants on `feedback`, `profiles`, or `rooms`
  - `anon_exec = f` and `auth_exec = f` on all `SECURITY DEFINER` functions
- [ ] **Step 5: Local commit** (detailed message, no push).

---

## Phase 3 — P1 Contract Alignment & Incomplete Flows

### Task 6: Wire Cover/Description Clearing, Plan-Based `/extendRoom`, Passcode Stub Cleanup & `getStats.ts`

**Files:**
- Modify: `server/routes/roomConfigRouter.ts:145-170`, `server/routes/roomConfigRouter.ts:415-430`, `server/routes/roomConfigRouter.ts:545-570`, `server/routes/roomConfigRouter.ts:710-750`
- Modify: `server/routes/roomLifecycleRouter.ts:60-125`
- Modify: `server/utils/getStats.ts:45-150`
- Modify: `server/lifecycle/backgroundMaintenance.ts:120-220`
- Modify: `src/components/MyRooms/RoomCard.tsx:275-318`
- Modify: `src/components/Create/Create.tsx:325-355`
- Test: `server/routes/roomConfigRouter.test.ts`, `server/routes/roomLifecycleRouter.test.ts`, `server/lifecycle/backgroundMaintenance.test.ts`

**Interfaces:**
- Produces:
  - `POST /updateRoomCover`: passes `p_clear_cover = (coverPhoto === null || coverPhoto === "")`.
  - `POST /updateRoomSettings`: passes `p_clear_description = (roomDescription === "" || roomDescription === null)`.
  - `POST /checkPasscodeAvailability`: returns `{ available: true, deprecated: true }` or documents non-uniqueness; dead `rooms_passcode_fingerprint_key` `23505` handlers removed.
  - `POST /extendRoom`: enforces `max_room_duration_hours` from `public.resolve_account_entitlement($1)` instead of hardcoded 3h.
  - `getStats.ts`: drops `rooms.password`, counts `numSubs` from `public.account_room_limits WHERE plan_id = 'premium' AND enabled = true`.
  - `backgroundMaintenance.ts`: deduplicates `saveRooms()` via `new Set(rooms.values())`; `expireRooms()` removes all alias keys (`roomId`, `joining_id`, legacy name) matching the expired `Room` instance.
  - `Create.tsx`: changes `>= 1 * 1024 * 1024` to `> 1 * 1024 * 1024` (matching server); updates "Upgrade to Premium" link/copy per Decision Gate 3.

- [ ] **Step 1: Write failing tests** for cover/description clearing, 4h/24h `/extendRoom`, `saveRooms` deduplication, `expireRooms` alias cleanup, and `getStats` SQL.
- [ ] **Step 2: Run tests to verify failure**.
- [ ] **Step 3: Implement changes** across the listed files.
- [ ] **Step 4: Re-run tests + `npm run build`**.
- [ ] **Step 5: Local commit** (detailed message, no push).

### Task 7: Fix Abuse Reporting, Realtime Notification Contract, Invitations & `Join` Aliases

**Files:**
- Modify: `src/components/UserMenu/UserMenu.tsx:220-239`
- Modify: `src/components/TopBar/RoomHeader.tsx:80-110`, `src/components/TopBar/RoomHeader.tsx:300-345`
- Modify: `server/routes/feedbackRouter.ts:80-120`, `server/routes/feedbackRouter.ts:245-290`
- Modify: `src/components/Notifications/useNotifications.ts:220-285`
- Modify: `server/notifications/notificationRouter.ts:365-410`
- Modify: `server/notifications/webhooks/brevoWebhookAdapter.ts:155-185`
- Modify: `server/utils/supabase.ts:160-185`
- Modify: `src/components/Join/Join.tsx:720-735`
- Modify: `server/room/roomHostCoordinator.ts:145-165`
- Modify: `server/room/roomLifecycleCoordinator.ts:115-175`
- Test: `server/routes/feedbackRouter.test.ts`, `server/notifications/webhooks/providerWebhooks.test.ts`, `server/invitations/invitationSystem.test.ts`

**Interfaces:**
- Produces:
  - `UserMenu`: passes `targetRoomId={roomId}` (and verified `targetUserId` if present) to `ReportModal`.
  - `RoomHeader`: adds a "Report Room" menu item opening `ReportModal`, removes dead `isLocked`/`onToggleLock`/`lockOp` references.
  - `feedbackRouter.ts`: validates UUID format on `targetUserId`/`targetRoomId` (returning `400`, not `500`), uses `consumeRateLimitToken` instead of in-memory limiter, derives default `appVersion` from `package.json`.
  - `useNotifications.ts`: listens for `notification:read_all` (matching server) and enables polling fallback (`['polling', 'websocket']`).
  - `notificationRouter.ts`: checks `rowCount === 0` after `INSERT INTO room_invitations ... ON CONFLICT DO NOTHING` and returns `409` instead of emailing a dead token; also checks `notifyUser(...)` return value and returns `{ success: true, invitationCreated: true, notificationDelivered: Boolean(notif) }` instead of masking delivery failures as success.
  - `brevoWebhookAdapter.ts`: requires `parsed.ts` for `producer-signature` replay protection and removes `req.query?.token` static credential fallback (header/signature only).
  - `supabase.ts`: paginates `listUsers` fallback loop (bounded) instead of stopping at page 1 (100 users).
  - `Join.tsx`: passes `aliases` (`joiningId`, `roomId`) to `saveAdmissionSession` in `handlePasscodeSubmit`.
  - `roomHostCoordinator.ts`: appends `:${this.hostEpoch}` to `ROOM_HOST_TRANSFER` `eventId`; fixes `broadcastHostChange` comment/state expectation.
  - `roomLifecycleCoordinator.ts`: passes accurate `isPermanent` / `reason` in `scheduleInactivityTimeoutIfNeeded`.

- [ ] **Step 1: Add/update failing tests** for invalid UUID abuse reports (`400`), `notificationId` conflict (`409`), missing webhook `ts` rejection (`401`), and `hostEpoch` transfer notification idempotency.
- [ ] **Step 2: Run targeted tests to confirm failure**.
- [ ] **Step 3: Implement changes** across the listed files.
- [ ] **Step 4: Re-run tests + `npm run build`**.
- [ ] **Step 5: Local commit** (detailed message, no push).

---

## Phase 4 — P2 Reliability, Tests, Cleanup & Docs

### Task 8: Fix `test:auth-matrix` Hang, Expand CI & Run Full 62-Script Verification

**Files:**
- Modify: `server/auth.authorization.matrix.test.ts` (close open timers/handles or add timeout/mock cleanup)
- Modify: `.github/workflows/nodejs.yml`

- [ ] **Step 1: Reproduce hang** with `timeout` (`npx tsx server/auth.authorization.matrix.test.ts`) and identify the open handle (`setInterval`, Redis client, or HTTP server).
- [ ] **Step 2: Fix teardown** in the test (or add `process.exit(0)` only after proper `.close()`/`clearInterval()`).
- [ ] **Step 3: Run all non-live-DB unit/router/security test scripts** and record exact pass/fail counts.
- [ ] **Step 4: Expand `.github/workflows/nodejs.yml`** to run all deterministic router, security, notification, and frontend consistency tests (not just 3).
- [ ] **Step 5: Local commit** (detailed message, no push).

### Task 9: Frontend Hygiene, Safe Redirects, Dead Code Warnings & Docs Reconciliation

**Files:**
- Modify: `src/components/Auth/Login.tsx:65-100` (use `getSafeRedirectUrl`)
- Modify: `src/components/Auth/Signup.tsx:245-260`, `src/components/Auth/Signup.tsx:400-415` (use `getSafeRedirectUrl`, fix `isDuplicate` dep, remove unused `Badge` import)
- Modify: `src/components/Settings/SettingsModal.tsx:165-190` (persist `pref_disable_chat_sound` via `updateUserProfile`)
- Modify: `src/components/Profile/Profile.tsx:180-285` (revoke object URL, revert/toast on `updatePreference` failure, remove unused imports)
- Modify: `src/components/Debug/Debug.tsx` (remove `?key=` URL ingestion, add React `key` props, responsive `ResponsiveContainer`)
- Modify: `src/components/Support/Support.tsx:115-150` (fix misleading TURN/live-passcode claims, remove unused `IconAlertTriangle`)
- Modify: `src/utils/feedbackClient.ts:55-68` (use app version constant instead of hardcoded `"1.0.3"`)
- Modify: `email-service/src/server.ts:115-130` (return HTTP `503` from `/healthz` when unconfigured, so Docker healthcheck fails accurately)
- Modify: `server/utils/postgres.ts:75-137` (remove unused `updateObject`/`insertObject` or guard with strict identifier allowlist; validate `table`/column identifiers in `upsertObject` used by `mediaMetadataRouter.ts:99`)
- Modify: `server/utils/youtube.ts:115-245` (add `AbortSignal.timeout(5000)` to Innertube & HTML scrape fetches)
- Modify: `server/room.ts` (remove dead `isValidUUID` / unused closures; align `isBanned` signature usage)
- Modify: `src/components/App/App.tsx` (remove dead `CMD:changeController` / `REC:changeController` listener/emitter)
- Modify: `README.md` (fix mandatory passcode claim, `/support` claim, missing `test:webhook-adversarial`, `@mantine/dates`, `sql/schema.sql` note, port `6543`, transcoding wording)

- [ ] **Step 1: Apply all targeted P2 cleanups** (no file deletions; keep legacy files intact per repo policy).
- [ ] **Step 2: Run full verification:** `npm run build`, `npm --prefix email-service test`, `npm run test:zero-client-db`, `npm run test:frontend-phase5`.
- [ ] **Step 3: Local commit** (detailed message, no push).

### Optional Follow-Up Tasks (Separate Plans If Wanted)
- **Admin Feedback Triage UI** for existing `GET/PATCH /api/admin/feedback*` routes.
- **Billing / Subscriptions Integration** (Stripe or Razorpay + webhooks) for `subscription_plans` upgrades.
- **Modularize `App.tsx` (4,724 lines) & `room.ts` (1,926 lines)** and lazy-load `dashjs`/`hls.js` inside player adapters only.
- **Server-side age-eligibility attestation** if regulatory compliance requires stronger than the current client-side 18+ gate.
