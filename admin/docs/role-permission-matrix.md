# CoWatch Admin — Role & Permission Model

**Decision:** Five predefined administrative roles with strict least-privilege access. Viewing information is separated from performing mutations. High-impact operations require explicit backend authorization and append-only immutable audit records.

> **Reconciliation note:** Defines the finalized target product model. Current live `public.admin_members` and `server/utils/adminAuth.ts` still enforce the 4-role colon-notation schema until an approved migration reconciles them (see Section 7). No code or database changes are made in this document.

---

## 1. Administrative Roles (Five Fixed Roles, One Role per Admin)

| Rank | Role | Role Key | Responsibility | Access Level |
| :---: | --- | --- | --- | --- |
| **5** | **Platform Owner** | `platform_owner` | Owns platform; controls critical security, ownership, and role/permission assignments (cannot modify/delete audit history) | Full control |
| **4** | **Super Administrator** | `super_admin` | Platform ops, lower-level admin management, system health, diagnostics, email retry, announcements (cannot modify Owner or transfer ownership) | Broad administrative control |
| **3** | **Administrator** | `admin` | Users, rooms, routine restrictions/restorations, notifications, entitlements (cannot manage admin roles, security policies, or infra config) | Operational control |
| **2** | **Moderator** | `moderator` | Reviews reports & evidence, removes participants (when authorized), applies permitted restrictions, resolves reports | Moderation control |
| **1** | **Read-only Operator** | `read_only` | Monitors dashboards, directories, health, and granted audit records — **zero mutations anywhere** | Read-only |

---

## 2. Module-Level Permission Matrix

Legend: **Full** = permitted actions · **Limited** = explicit action-level subset only · **View** = read-only · **No access** = denied (`403`).

| Module / Permission | Owner | Super Admin | Admin | Moderator | Operator |
| --- | --- | --- | --- | --- | --- |
| Dashboard | Full | Full | Full | Limited | View |
| User directory | Full | Full | Full | Limited | View |
| User details | Full | Full | Full | Limited | View |
| User restrictions | Full | Full | Limited | Limited | No access |
| User suspension | Full | Full | Limited | No access | No access |
| User restoration | Full | Full | Limited | Limited | No access |
| Room directory | Full | Full | Full | Full | View |
| Room details | Full | Full | Full | Full | View |
| Room termination | Full | Full | Limited | Limited | No access |
| Participant removal | Full | Full | Limited | Full | No access |
| Moderation queue | Full | Full | Full | Full | View |
| Report resolution | Full | Full | Limited | Full | No access |
| Enforcement history | Full | Full | Full | Limited | View |
| Analytics | Full | Full | Full | Limited | View |
| Subscriptions | Full | Full | Limited | No access | View |
| Notifications | Full | Full | Full | No access | View |
| Email operations | Full | Full | Limited | No access | View |
| System health | Full | Full | Limited | No access | View |
| System diagnostics | Full | Full | Limited | No access | View |
| Audit logs | Full | Full | View | Limited | View |
| Administrator management | Full | Limited | No access | No access | No access |
| Role management | Full | No access | No access | No access | No access |
| Permission management | Full | No access | No access | No access | No access |
| Platform security settings | Full | Limited | No access | No access | No access |
| Admin profile | Full | Full | Full | Full | Full |
| Appearance preferences | Full | Full | Full | Full | Full |

---

## 3. Action-Level Permissions (Authoritative 23 Keys)

| Permission Key | Description | Allowed Roles | Backend Status |
| --- | --- | --- | --- |
| `users.read` | View user directory and profiles | Owner, Super Admin, Admin, Moderator, Operator | `LIVE` |
| `users.restrict` | Apply temporary restrictions | Owner, Super Admin, Admin, Moderator | `LIVE` *(room access)* |
| `users.suspend` | Suspend an account | Owner, Super Admin, Admin | `LIVE` *(no admin-vs-admin guard split yet)* |
| `users.restore` | Restore an account | Owner, Super Admin, Admin, Moderator *(subject to suspension reason)* | `LIVE` *(needs security-reason check)* |
| `rooms.read` | View rooms and participants | All roles | `LIVE` |
| `rooms.terminate` | Terminate a room | Owner, Super Admin, Admin, Moderator | `LIVE` |
| `rooms.participants.remove` | Remove a participant | Owner, Super Admin, Admin, Moderator | `PROPOSED` *(admin kick API missing)* |
| `moderation.reports.read` | Review reports | All roles | `LIVE` |
| `moderation.reports.resolve` | Resolve reports | Owner, Super Admin, Admin, Moderator | `LIVE` |
| `moderation.enforcement.read` | View enforcement history | All roles | `LIVE` |
| `notifications.manage` | Create and manage announcements | Owner, Super Admin, Admin | `LIVE` |
| `email.operations.read` | Inspect email processing | Owner, Super Admin, Admin, Operator | `LIVE` |
| `email.jobs.retry` | Retry failed email jobs | Owner, Super Admin | `LIVE` |
| `system.health.read` | View infrastructure health | All roles | `LIVE` |
| `system.diagnostics.read` | View diagnostic information | Owner, Super Admin, Admin, Operator | `LIVE` |
| `analytics.read` | View analytics | All roles | `PARTIAL` |
| `subscriptions.manage` | Manage subscription records & entitlements *(no billing)* | Owner, Super Admin, Admin | `LIVE` |
| `audit.read` | View audit records | All roles *(scoped per role)* | `LIVE` |
| `admins.read` | View administrator accounts | Owner, Super Admin | `LIVE` |
| `admins.manage` | Create, update & deactivate administrators | Owner, Super Admin *(cannot touch Owner or grant Super Admin)* | `LIVE` *(rank guard needs tightening)* |
| `roles.manage` | Create or modify role assignments | Owner only | `PROPOSED` |
| `security.manage` | Modify platform-wide security settings | Owner only | `PROPOSED` |
| `profile.manage` | Manage own administrator profile | All roles | `PARTIAL` |

**Fine-grained restrictions:**
- An admin cannot suspend another admin of equal or higher rank.
- A moderator cannot restore an account suspended for a platform-security reason.
- A Super Administrator cannot modify, deactivate, or replace the Platform Owner or transfer ownership.

---

## 4. Critical-Action Safeguards & Non-Negotiable Rules

| Action | Required Safeguard |
| --- | --- |
| Suspend a user | Reason, duration or permanent status, confirmation, audit event |
| Restore a user | Reason, audit event |
| Terminate a room | Reason, impact warning, confirmation, audit event |
| Remove participant | Reason, audit event |
| Resolve a report | Resolution category, moderator notes, audit event |
| Retry failed email job | Eligibility check, retry limit, audit event |
| Change administrator role | Owner authorization, audit event |
| Deactivate administrator | Confirmation, session revocation, audit event |
| Change security settings | Owner authorization, re-authentication, audit event |
| Export sensitive records | Explicit permission, purpose, audit event |

**8 non-negotiable security rules:**
1. No self-escalation.
2. No owner modification by any other role.
3. No audit deletion or modification (append-only DB trigger + revoked `UPDATE`/`DELETE`/`TRUNCATE`).
4. No frontend-only authorization.
5. No role trust from client input (derive from verified session + active `admin_members`).
6. Session revocation on admin deactivation.
7. Sensitive information minimization per role.
8. No silent enforcement (actor, target, reason, result, timestamp on every mutation).

---

## 5. Permission Evaluation Model

```text
Authenticated Admin
  → Verify auth session (Supabase Auth today; planned app_auth aud:"admin")
  → Resolve active admin membership (public.admin_members WHERE revoked_at IS NULL)
  → Resolve assigned role & 23 explicit action-level permissions
  → Check requested action (+ rank/reason safeguards)
     ├─ Denied  → HTTP 403
     └─ Allowed → Execute operation → Append immutable audit event
```

---

## 6. Role Assignment & Governance (V1 Decisions)

- Five fixed roles, **one role per administrator**, **no custom roles**, **no permission overrides**.
- Initial `platform_owner` established via controlled one-time bootstrap (`katamganesh61@gmail.com` / `0852a8ca-bb53-4870-abd6-d5f368259e4f` currently seeded as `super_admin`).
- Role assignment/modification: **Owner only**.
- Admin deactivation instead of physical deletion (retain audit history).
- Mandatory audit event on every role change; periodic owner access review.

---

## 7. Reconciliation Gap vs Current Live Code & DB

| Current Live (`public.admin_members` / `server/utils/adminAuth.ts`) | Target V1 Model | Required Migration (Later, Approved) |
| --- | --- | --- |
| 4 roles (`super_admin`, `moderator`, `support`, `analyst`) | 5 roles (`platform_owner`, `super_admin`, `admin`, `moderator`, `read_only`) | Update CHECK constraint; promote `0852a8ca-bb53-4870-abd6-d5f368259e4f` → `platform_owner`; rename/map `analyst` → `read_only`; retire/map `support` |
| Colon keys (`users:read`, `users:write`, `rooms:moderate`, `access:manage`, etc.) | 23 dot-notation keys (`users.read`, `users.restrict`, `users.suspend`, `users.restore`, `admins.manage`, `roles.manage`, `security.manage`, etc.) | Refactor `ROLE_PERMISSIONS` + route middleware + `admin/` `PermissionGate` keys + unit tests |
| Single `users:write` + `rooms:moderate` | Distinct `restrict`/`suspend`/`restore` + security-reason guard + rank checks | Add DB/API checks preventing admin-on-admin suspend & mod restoring security-suspended account |

---

## 8. Four Product Decisions (Recommended Defaults)

1. **Suspension policy:** Temporary restrictions only for Moderators *(recommended)* vs temporary account suspensions.
2. **Room termination:** Report-associated rooms only for Moderators *(recommended)* vs any active room.
3. **Administrator creation:** Owner-controlled `super_admin` creation *(recommended)* vs Super Admins creating other Super Admins.
4. **MFA:** Mandatory MFA for all admin accounts *(recommended once `app_auth` supports MFA)*.

*Trade-offs:* Low memory overhead (permissions cached per verified session); minimal latency; centralized policy checks and append-only audit writes eliminate inconsistent security gates.
