# CoWatch Admin — Navigation Flow Diagrams

Mermaid diagrams matching the stable screen IDs in [screen-inventory.md](./screen-inventory.md) and horizontal hierarchy in [navigation-architecture.md](./navigation-architecture.md).

## 1. Overall Application Navigation

```mermaid
flowchart TD
  Login["AUTH-001 Login (/login)"] -->|Authenticated + Active Admin| Dash["DASH-001 Overview (/)"]
  Login -->|403 Non-admin / Revoked| Denied["AUTH-008 Access Denied"]
  Denied -->|Sign Out| Login

  Dash --> Nav["TopNavigation (Horizontal, No Sidebar)"]
  Nav --> Users["USER-001 Users (/users)"]
  Nav --> Rooms["ROOM-001 Rooms (/rooms)"]
  Nav --> Mod["Moderation Dropdown"]
  Nav --> Sub["Subscriptions Dropdown"]
  Nav --> Ops["Operations Dropdown"]
  Nav --> Access["ACC-001 Access Control (/access)"]
  Nav --> Search["OVR-001 Global Search (Ctrl+K)"]
  Nav --> Alerts["OVR-002 Alerts Popover"]
  Nav --> Profile["OVR-003 Profile & Theme Menu"]

  Mod --> Reports["MOD-001 Abuse Reports"]
  Mod --> Feedback["MOD-004 Feedback Triage"]
  Mod --> Bans["MOD-005 Room Bans"]

  Sub --> Plans["SUB-001 Plans"]
  Sub --> Entitlements["SUB-002 Account Entitlements"]

  Ops --> Ann["NOTIF-001 Announcements"]
  Ops --> Broadcast["NOTIF-004 Broadcasts"]
  Ops --> Outbox["EMAIL-001 Email Outbox"]
  Ops --> Supp["EMAIL-005 Suppressions"]
  Ops --> Sys["SYS-001 System Health"]
  Ops --> Audit["AUD-001 Audit Logs"]

  Profile --> Account["PROF-001 Account Settings (/account)"]
  Profile --> Logout["OVR-006 Logout Confirm"]
  Logout --> Login
```

## 2. Authentication & Recovery Flow

```mermaid
flowchart TD
  Start["Direct URL / Visit"] --> HasSession{"Valid Admin Token?"}
  HasSession -->|No| Login["AUTH-001 Login (/login?next=...)"]
  HasSession -->|Expired / 401| Expired["AUTH-007 Session Expired Banner"]
  Expired --> Login
  HasSession -->|Yes| CheckRBAC{"Active public.admin_members?"}
  CheckRBAC -->|403 Unverified| Verify["AUTH-004 Email Verification Notice"]
  CheckRBAC -->|403 Non-admin / Revoked| Denied["AUTH-008 Access Denied"]
  CheckRBAC -->|200 OK| Target["Restore ?next or DASH-001"]

  Login -->|Forgot? — Planned app_auth| Forgot["AUTH-002 Forgot Password"]
  Forgot --> Reset["AUTH-003 Reset Password"]
  Reset --> Login
  Login -->|Network / Env Error| Recovery["AUTH-006 Auth Recovery State"]
  Recovery --> Login
```

## 3. User Management Flow

```mermaid
flowchart LR
  Dir["USER-001 User Directory"] -->|Type query| Search["USER-002 Search (?q=...)"]
  Search --> Drawer["USER-003 User Detail Drawer (/users/:id)"]
  Dir -->|Click row| Drawer

  Drawer --> TabRooms["USER-005 Owned Rooms"]
  Drawer --> TabReports["USER-006 Reports"]
  Drawer --> TabAudit["USER-007 Audit History"]
  Drawer -->|Restrict access| Restrict["OVR-009 Restrict Dialog (Tier 2)"]
  Drawer -->|Suspend / Unsuspend| Suspend["OVR-010 Suspend Dialog (Tier 2)"]
  Drawer -->|Notify user| Notify["USER-011 Direct Notify Dialog"]

  TabRooms -->|Open room| RoomDrawer["ROOM-005 Room Detail Drawer"]
  TabAudit -->|Full event| AuditDiff["AUD-002 Audit Diff Drawer"]
  Restrict --> Dir
  Suspend --> Dir
```

## 4. Watch Room Management Flow

```mermaid
flowchart LR
  Dir["ROOM-001 Room Directory"] -->|Filter status=active| Active["ROOM-002 Active Rooms"]
  Dir -->|Filter status=ended| Ended["ROOM-003 Ended Rooms"]
  Dir -->|Click row| Drawer["ROOM-005 Room Detail Drawer (/rooms/:id)"]
  Active --> Drawer
  Ended --> Drawer

  Drawer --> Parts["ROOM-006 Participants Tab"]
  Drawer --> Hist["ROOM-007 Lifecycle History Tab"]
  Drawer --> Media["CONT-001 Media / Link Summary"]
  Drawer -->|Toggle chat| Chat["OVR-011 Chat Dialog (Tier 1)"]
  Drawer -->|Force end| End["OVR-012 End Room Dialog (Tier 2)"]
  Drawer -->|Owner link| Owner["USER-003 Owner Drawer"]
  End --> Dir
```

## 5. Moderation Flow

```mermaid
flowchart TD
  ModMenu["Moderation Dropdown"] --> Rep["MOD-001 Abuse Reports"]
  ModMenu --> FB["MOD-004 Feedback Triage"]
  ModMenu --> Bans["MOD-005 Room Bans"]

  Rep -->|Click row| Detail["MOD-003 Report Detail Drawer"]
  Detail -->|Target user| UserD["USER-003 User Drawer"]
  Detail -->|Target room| RoomD["ROOM-005 Room Drawer"]
  Detail -->|Resolve / Dismiss| Resolve["OVR-013 Resolution Submit"]
  Resolve --> Rep

  FB -->|Status change| FBCheck{"409 Conflict?"}
  FBCheck -->|No| FB
  FBCheck -->|Yes| FBReload["Reload latest row + retry"]

  Bans -->|Unban| Unban["OVR-014 Unban Confirm (Tier 1)"]
  Unban --> Bans
```

## 6. Access Control Flow (`super_admin` Only)

```mermaid
flowchart LR
  List["ACC-001 Admin Directory"] -->|Grant Admin| Grant["OVR-020 Grant Dialog (Tier 2)"]
  List -->|Edit / Revoke| Edit["OVR-020 Role/Revoke Dialog"]
  Edit --> Guard{"Last Active super_admin?"}
  Guard -->|Yes| Err409["409 Conflict — Blocked"]
  Guard -->|No| Ok["Updated + Audit Logged"]
  Ok --> List
  List -->|History link| Audit["AUD-001 (?targetType=admin_member)"]
```

## 7. Operational Investigation Flow

```mermaid
flowchart LR
  Alert["OVR-002 Alerts / DASH-005"] -->|Health degraded| Sys["SYS-001 System Health"]
  Alert -->|Failed emails| Outbox["EMAIL-001 Outbox (?status=failed)"]
  Sys --> Cards["SYS-002..006 API / DB / Redis / Email / TURN"]
  Outbox -->|Inspect job| JobDrawer["OVR-018 Job Detail Drawer"]
  JobDrawer -->|Retry| Retry["EMAIL-004 Retry Dialog (Tier 1)"]
  Retry --> Outbox
  Outbox -->|Suppressed?| Supp["EMAIL-005 Suppressions"]
  Audit["AUD-001 Audit Logs"] -->|Row click| Diff["AUD-002 / OVR-019 JSON Diff Drawer"]
```
