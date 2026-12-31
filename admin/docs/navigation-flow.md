# CoWatch Admin — Navigation Flow Diagrams

Mermaid diagrams matching the 6-item horizontal navigation (`Overview · Users · Rooms · Moderation · Analytics · More`) and screen IDs in [screen-inventory.md](./screen-inventory.md).

## 1. Overall Application Navigation

```mermaid
flowchart TD
  Auth["AUTH-001 Login"] --> Gate{"Authorized Admin?"}
  Gate -->|No / 403| Denied["AUTH-008 Access Denied"]
  Gate -->|Yes| Shell["Admin Application Shell (Horizontal Nav)"]

  Shell --> Overview["DASH-001 Overview"]
  Shell --> Users["USER-001 Users"]
  Shell --> Rooms["ROOM-001 Rooms"]
  Shell --> Mod["MOD-001 Moderation"]
  Shell --> Anl["ANL-001 Analytics"]
  Shell --> More["More Dropdown"]

  More --> Sub["SUB-001 Subscriptions"]
  More --> Not["NOT-001 Notifications"]
  More --> Mail["MAIL-001 Email Operations"]
  More --> Sys["SYS-001 System Operations"]
  More --> Aud["AUD-001 Audit Logs"]
  More --> Acl["ACL-001 Access Control"]
  More --> Set["SET-001 Settings"]
```

## 2. Authentication Flow

```mermaid
flowchart TD
  Login["AUTH-001 Login"] --> Verify["Credential Verification"]
  Verify --> Email{"Email Verified?"}
  Email -->|No| VerifyEmail["AUTH-004 Email Verification"]
  Email -->|Yes| MFA{"MFA Enabled? (Future)"}
  MFA -->|Yes| TwoFA["AUTH-005 Two-Factor Auth"]
  MFA -->|No| RBAC{"Active admin_members?"}
  TwoFA --> RBAC
  RBAC -->|No| Denied["AUTH-008 Access Denied"]
  RBAC -->|Yes| Dash["DASH-001 Dashboard"]

  Login -->|Forgot?| Forgot["AUTH-002 Forgot Password"]
  Forgot --> Reset["AUTH-003 Password Reset"]
  Reset --> Login
```

## 3. User Management Flow

```mermaid
flowchart LR
  Dir["USER-001 User Directory"] --> Search["Search & Filter"]
  Search --> Detail["USER-002 User Details"]
  Detail --> T1["Overview"]
  Detail --> T2["USER-003 Activity"]
  Detail --> T3["USER-004 Watch Rooms"]
  Detail --> T4["USER-005 Reports"]
  Detail --> T5["USER-006 Audit History"]
  Detail --> Act["USER-007..009 / 011 Action"]
  Act --> Confirm["OVR-007 Confirmation Dialog"]
  Confirm --> Check["Backend RBAC + Audit Log"]
  Check --> Detail
```

## 4. Room Management Flow

```mermaid
flowchart LR
  Dir["ROOM-001 Room Directory"] --> Filter["ROOM-002 Active / 003 Ended / 004 Reported"]
  Filter --> Detail["ROOM-005 Room Details"]
  Detail --> P["ROOM-006 Participants"]
  Detail --> A["ROOM-007 Activity"]
  Detail --> M["ROOM-008 Moderation"]
  M --> End["ROOM-009 Termination Dialog"]
  P --> Kick["ROOM-010 Removal (Proposed)"]
  End --> Check["Backend RBAC + Audit Log"]
  Check --> Dir
```

## 5. Moderation Flow

```mermaid
flowchart TD
  Over["MOD-001 Moderation Overview"] --> Queue["MOD-002 Report Queue"]
  Queue --> Detail["MOD-003 Report Details"]
  Detail --> Ev["MOD-004 Evidence Tab"]
  Detail --> Ent["USER-002 / ROOM-005 Entity Link"]
  Detail --> Enforce["MOD-008 Enforcement Confirmation"]
  Enforce --> Resolve["MOD-009 Report Resolution"]
  Resolve --> Hist["MOD-007 Enforcement History / AUD-002"]
```

## 6. Access Control Flow

```mermaid
flowchart LR
  ACL["ACL-001 Access Control"] --> Admins["ACL-002 Admin Directory"]
  ACL --> Roles["ACL-004 Role Directory"]
  Admins --> Det["ACL-003 Admin Details"]
  Det --> Perm["ACL-008 Assign Role"]
  Roles --> RDet["ACL-005 Role Details"]
  Perm --> Confirm["ACL-010 Confirmation (409 Last super_admin)"]
  Confirm --> Audit["ACL-011 / AUD-002 Audit Event"]
```

## 7. Operational Investigation Flow

```mermaid
flowchart LR
  Alert["OVR-002 Notifications / DASH-005"] --> Sys["SYS-001 System Health"]
  Alert --> Mail["MAIL-004 Failed Email Jobs"]
  Sys --> Sub["SYS-002..006 API / DB / Redis / Worker / Metrics"]
  Mail --> MDet["MAIL-005 Email Details"]
  MDet --> Retry["MAIL-007 Retry Confirmation"]
  Retry --> Mail
  Aud["AUD-002 Audit Directory"] --> ADet["AUD-003 Audit Event Details"]
```
