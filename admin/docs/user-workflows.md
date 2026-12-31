# CoWatch Admin — Core User Workflows

All 12 administrative workflows using the finalized screen IDs in [screen-inventory.md](./screen-inventory.md).

1. **WF-01 Authentication & Logout:** `AUTH-001` → credential check → (`AUTH-004` if unverified, `AUTH-005` future if MFA) → `GET /api/admin/me` RBAC → `DASH-001` (or `AUTH-008` on `403`). Sign out via `OVR-003 → AUTH-009` → `/login`.
2. **WF-02 Password Recovery *(Proposed `app_auth`)*:** `AUTH-001 → AUTH-002` (anti-enumeration email) → ZeptoMail link → `AUTH-003` (revokes sessions) → `AUTH-001`.
3. **WF-03 User Search & Inspection:** `USER-001` / `OVR-001` → filter/search → `USER-002` (`Overview`, `USER-003`, `USER-004`, `USER-005`, `USER-006`). API: `GET /api/admin/users`, `GET /api/admin/users/:id`.
4. **WF-04 User Restriction, Suspension & Restoration:** `USER-002` → `USER-007` (room access), `USER-008` (suspend), or `USER-009` (restore) → `OVR-007` mandatory reason → backend RBAC (`users:write`) + audit log → updated `USER-002`. Blocks self-suspend (`400`) & moderator→`super_admin` (`403`).
5. **WF-05 Room Inspection & Moderation:** `ROOM-001..004` → `ROOM-005` (`ROOM-006..008`) → chat toggle (`PATCH /chat`) or `ROOM-009` termination (`POST /end`, Tier 2 reason) → live disconnect + DB + audit. (`ROOM-010` kick is `PROPOSED`.)
6. **WF-06 Report Review & Resolution:** `MOD-001 → MOD-002` → `MOD-003` (`MOD-004` evidence + entity links) → `MOD-008` enforcement / `MOD-009` resolution → `MOD-007` / `AUD-002`. API: `GET/PATCH /api/admin/moderation/reports*` (+ `/api/admin/feedback*` with `409` optimistic concurrency).
7. **WF-07 Subscription & Entitlement Management:** `SUB-001` / `SUB-002` → `SUB-006` / `SUB-007` → `SUB-009` confirm (`subscriptions:write`) → `PATCH /api/admin/subscriptions/accounts/:userId` (plan + 5 quota overrides, no billing) → audit log.
8. **WF-08 Announcement Creation & Publication:** `NOT-001 → NOT-002 → NOT-004` / `NOT-005` → `NOT-007` audience (`announcements:write`) → publish → `NOT-008` / `NOT-009`. All-user broadcast uses Tier 3 typed confirmation (`OVR-007`).
9. **WF-09 Email Failure Inspection & Recovery:** `MAIL-001 → MAIL-004` (failed filter) → `MAIL-005` details → `MAIL-007` retry (`emails:write`, `POST /api/admin/emails/outbox/:id/retry`) → audit log → refreshed `MAIL-003`.
10. **WF-10 Platform Health Investigation:** `OVR-002` / `DASH-006 → SYS-001` → inspect `SYS-002..006` & `SYS-008` (`system:read`, `GET /api/admin/system/health`, `/stats/redis`, `/timeSeries`). Partial failures isolate to the affected service card.
11. **WF-11 Audit Event Investigation:** `AUD-001 → AUD-002` (filter actor/action/target/date) → `AUD-003` immutable `before_state`/`after_state` diff (`audit:read`) → cross-link `AUD-005` actor. Read-only.
12. **WF-12 Administrator & Permission Management:** `ACL-001 → ACL-002` / `ACL-004` → `ACL-009` grant (`POST /access/members`) or `ACL-008` edit/revoke (`PATCH/DELETE`) → `ACL-010` confirmation (`409` blocks last active `super_admin`) → `ACL-011` audit record (`access:manage`).
