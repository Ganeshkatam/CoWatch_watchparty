# CoWatch

![CoWatch Preview](./web/public/screenshot_full.webp)

CoWatch is a private, real-time synchronized video streaming and collaborative watch party platform built with React 18, TypeScript, Vite 7, Node.js (v20+ / v24 LTS), Express 5, Socket.IO 4, and PostgreSQL via Supabase. Watch movies, YouTube videos, live streams, torrents, or browse the web together with sub-second synchronization, low-latency WebRTC video and audio chat, persistent room management, and an enterprise transactional notification and email subsystem.

---

## Key Features

### 1. Real-Time Video Synchronization & Media Engines
- **Sub-Second Playback Sync**: Host-authoritative and shared playback states keep play, pause, seek, and track changes synchronized across all room participants with sub-second accuracy.
- **Dedicated Seek Controls**: One-click 10-second rewind (`-10s`) and forward (`+10s`) controls with eager client-side seek dispatch and visual badge feedback.
- **Multiple Supported Media Formats**:
  - **YouTube Integration**: In-dock YouTube video search via the YouTube Data API v3 and direct URL pasting with unified player controls.
  - **Direct Video Streams**: Supports direct HTTP and HTTPS media files (MP4, WebM) with native hardware acceleration.
  - **Adaptive Bitrate Streaming**: Smooth playback of HTTP Live Streaming (HLS `.m3u8` via `hls.js`) and MPEG-DASH (`.mpd` via `dashjs`).
  - **WebTorrent (P2P)**: In-browser peer-to-peer torrent streaming directly from magnet links with swarm acceleration.
  - **Screen Sharing**: High-framerate, low-latency screen and audio sharing routed directly into the primary player viewport via WebRTC.

  - **Local File Streaming**: Stream local video files directly to participants or transcode on-the-fly.
  - **Interactive Playlist Dock**: Drawer-based playlist queue supporting reordering, queue additions, and instant switching.
- **Cross-Platform Picture-in-Picture (PiP)**: Full support for native browser Picture-in-Picture on both desktop and mobile devices, integrated with the browser MediaSession API for OS-level lock screen and media center controls.

### 2. Real-Time Video Chat & Audio Engineering
- **Multi-Party Video & Voice Mesh**: Ultra-low latency camera and microphone streaming powered by WebRTC and Mediasoup.
- **Enhanced Voice Clarity & Gain Booster**: Web Audio API gain booster and automatic gain control (AGC) constraints ensure clear vocal volume even alongside loud movie audio.
- **Acoustic Echo Cancellation**: Isolated audio pipelines and separated device audio routing eliminate feedback loops and dual-playback echo between video chat and stream playback.
- **Media Preflight ("Green Room")**: Dedicated pre-join device verification screen (`/preflight/:roomId`) enabling camera and microphone selection, audio level VU monitoring, local video preview, speaker test sounds, and browser autoplay permission checks before entering the live stage.

### 3. In-Room Chat & Interactive Social Features
- **Real-Time Messaging**: Socket.IO-powered chat with optimistic zero-latency delivery and automatic reconnection recovery.
- **Rich Message Capabilities**: Interactive emoji reaction picker (`@emoji-mart/react`), inline message editing, deletion, URL auto-linkification, and user mentions.
- **Embedded Video Cards**: Shared media links generate rich embedded cards (`ChatVideoCard`) directly inside the chat timeline with one-click queue and play actions.
- **Live Participant Roster**: Real-time presence list with participant status badges, audio/video indicators, and host management menus.

### 4. Circular Quadrant Navigation Dial
- **Corner-Docked Frosted Dial**: Minimalist, corner-docked circular quadrant navigation wheel (`CircularNavigationWheel`) built with clean frosted glassmorphism and permanent section labels.
- **Smart Viewport Adaptation**:
  - **Desktop**: Subtle quadrant dial positioned in the corner with boundary-restricted hover activation.
  - **Mobile**: Dedicated floating trigger button that opens the radial quadrant dial for comfortable one-thumb navigation.
- **Instant Destination Access**: Direct 1-tap switching between Home, Create Room, My Rooms, and Join Room.

### 5. Room Management & Persistence ("My Rooms")
- **Centralized Room Hub**: Dedicated room management portal at `/myrooms` and deep inspection view at `/myrooms/:roomId`.
- **Ephemeral vs. Permanent Rooms**:
  - **Ephemeral Rooms**: Temporary sessions with automatic expiration and cleanup upon conclusion.
  - **Permanent Rooms**: Authoritative database-backed permanent rooms (`set_room_permanence_authoritative`) that remain open and reusable for recurring watch parties.
- **Room Customization & Details**: Configure custom room titles, descriptions, cover images, passcodes, and view creation dates and lifecycle status.
- **Post-Room Landing Page**: Dedicated post-session conclusion screen (`/room-ended`) providing party summaries and return routing.

### 6. Host Session Governance & Security Boundaries
- **Host Start Gate**: Rooms require the host to formally start the session before non-host participants can join the live watch stage.
- **Dynamic Host Delegation**: When an active host exits a room with active participants, the host can explicitly assign a successor or allow the platform to deterministically promote the next participant in the active roster.
- **Automatic Owner Reclaim**: When the original room owner re-enters their room, host authority automatically and immediately reverts to the owner, demoting interim hosts with real-time UI synchronization.
- **Strict Host-Only UI Exclusion**: Non-hosts are strictly prevented from viewing or interacting with host controls. Moderation menus, passcodes, room settings, participant kick/ban controls, invite triggers, and playback locks are conditionally excluded from rendering rather than merely hidden via CSS.
- **Mandatory Room Passcodes**: Every room is protected with a secure passcode verified server-side.
- **Moderation Tools**: In-room host capability to mute, kick, or ban disruptive participants by user ID and session.

### 7. User Accounts, Authentication & Safety
- **Custom First-Party Auth (default) & Supabase Compatibility**: `AUTH_ENGINE=custom` (default) uses Argon2id passwords, opaque PostgreSQL sessions (`cw_sid` / `cw_admin_sid`), CSRF tokens, TOTP/WebAuthn passkey MFA, and recovery codes stored in the non-exposed `app_auth` schema. Supabase Auth remains selectable for rollback.
- **Mandatory Email Verification**: Gated route protection (`RequireVerifiedEmail`) ensures unverified accounts cannot create or join rooms until verified.
- **Google OAuth Integration**: One-click Google sign-in with automatic synchronization of age eligibility and terms of service acceptance.
- **User Profiles**: Profile customizer (`/account/profile`) for display names, avatars, and appearance modes (Light, Dark, System).
- **Compliance & Safety**: Mandatory age verification, Terms of Service (`/terms`), Privacy Policy (`/privacy`), Community Guidelines (`/community-guidelines`), FAQ (`/faq`), and User Abuse Reporting (`/support`).

### 8. Notification Subsystem & Outbox Email Engine
- **In-App Notification Center**: Slide-out notification drawer with live unread counter badges, WebSocket push updates, and persistent PostgreSQL storage.
- **Canonical Action Contract**: Deterministic routing resolver (`open_room`, `join_room`, `go_home`, `dismiss`) guaranteeing safe user navigation across expired sessions and moderation actions.
- **Direct Username Invitations**: Authoritative server-side dispatch (`POST /api/notifications/invite`) with caller authorization, anti-enumeration safeguards, and rate limiting.
- **Remote Standalone Email Service**: ZeptoMail-only delivery adapter runs in the independently deployed `email-service/` process.
- **Durable PostgreSQL Outbox**: CoWatch atomically creates notification and email-outbox records, then exposes lease-fenced claim and acknowledgement operations over authenticated HTTPS.
- **Delivery Reliability**: Per-job leases, bounded worker concurrency, retry scheduling, stalled-lease recovery, and SHA-256 hashed recipient suppression.
- **Credential Isolation**: Provider credentials and sender identities exist only in the remote email-service environment; CoWatch retains webhook signing secrets and delivery state.
- **Development Dry Run**: The remote service can simulate provider acceptance in non-production environments without external credentials.

### 9. Flexible 2-Redis (or 3/4-Redis) Architecture
- **Consolidated 2-Instance Production Default**: Uses two isolated Upstash/Redis instances with shared TCP connections (no duplicate clients or double disconnects on shutdown), while remaining compatible with 3- or 4-instance dedicated deployments:
  - **Core + Security (`REDIS_CORE_URL`)**: Distributed leases, locks, cache-invalidation pub/sub, and rate limits. (Optional separate `REDIS_URL` for a dedicated Security instance.)
  - **Edge + Metrics (`REDIS_EDGE_URL`)**: Disposable L2 cache, room presence hash, and 24–48h hourly API traffic/latency metrics. (Optional separate `REDIS_METRICS_URL` for a dedicated Metrics instance.)
- **Redis-First Reads & DB-First Writes**: Hot read paths (`platformSettings`, `profile`, `roomInfo`, `roomEntitlements`, admin `overview`/`analytics`/`moderation/summary`/`system/health`/`plans`) read **L1 RAM → Redis Edge → PostgreSQL** and populate Redis on miss. Mutations write **PostgreSQL first**, then update or invalidate affected Redis keys and broadcast cross-instance invalidation.
- **Security Invariant**: Auth/session revocation, RBAC, and write-time quotas remain authoritative in PostgreSQL (never decided from Redis Edge).

### 10. Standalone Platform Admin Panel (`admin/`)
- **Independent Package & Deployment**: Built with React 18, TypeScript, Vite 7, and GSAP (`gsap.matchMedia()`) — deployed separately to Vercel with path-scoped builds (`admin/vercel.json`) and CDN `no-store` headers for `/version.json`.
- **Documented Top Navigation**: Permission-filtered horizontal top bar (`Home · Users · Rooms · Moderation · Analytics · More`, no permanent sidebar) with a redesigned mobile bottom-sheet `Menu`.
- **Isolated Settings Surfaces**: Super-admin **Platform Settings** (`/settings`, `/api/admin/settings`, `access:manage` only under `More`) are strictly isolated from personal **Account Settings** (`/account`, `/api/admin/account/settings`, exclusively under the Profile menu).
- **Responsive Design & Motion**: Per-section layouts (2×2 phone KPI grids, horizontal snap-scroll KPI rails, balanced 2-col tablet grids, native mobile bottom sheets, omitted decorative auth hero blocks on `≤ 900px`), GSAP-animated loading skeletons across all pages, and `prefers-reduced-motion` support.
- **Full Overlay Isolation**: Portaled modals, drawers, command palette, and mobile detail sheets lock background `#root` with `inert` + `aria-hidden`, trap keyboard focus, contain scroll (`overscroll-behavior: contain`), and handle nested `Escape` safely.
- **Live System Health**: Concurrent deduplicated `PING` latency probes for active Redis tiers, real container CPU/memory/heap metrics, and Redis-persisted 24h API traffic/latency charts.

---

## Tech Stack

### Frontend
- **Framework**: React 18 with TypeScript 5
- **Bundler**: Vite 7
- **UI System**: Mantine v8 (`@mantine/core`, `@mantine/notifications`, `@mantine/dates`, `@mantine/hooks`)
- **Icons**: Tabler Icons (`@tabler/icons-react`)
- **Streaming & Media**: HLS.js, Dash.js, WebTorrent
- **Real-Time & WebRTC**: Socket.IO Client 4, Mediasoup Client 3
- **Social & Interactive**: Emoji Mart (`@emoji-mart/react`), React QR Code, Recharts

### Backend
- **Runtime**: Node.js (v20+ / v24 LTS) with `tsx`
- **Framework**: Express 5
- **WebSockets**: Socket.IO 4
- **Database**: PostgreSQL (via Supabase) with `pg` connection pool
- **Cache & Message Broker**: Redis / Upstash (via `ioredis`)
- **Email Delivery**: Independently deployed `email-service/` (ZeptoMail-only REST API adapter)
- **Process Manager**: PM2

---

## Quick Start

### 1. Prerequisites
- **Node.js**: v20 or v24 LTS
- **npm**: v9 or higher
- **Supabase Project**: For PostgreSQL database, authentication, and storage
- **Redis Instance** (Optional for local development, recommended for multi-worker scaling)

### 2. Clone the Repository
```bash
git clone <your-repository-url>
cd cowatch
```

### 3. Install Dependencies
```bash
npm install
```

### 4. Configure Environment Variables
Copy `.env.example` to create your local `.env`:
```bash
cp .env.example .env
```

Populate the required configuration variables:
```env
# Server Configuration
PORT=8080
HOST=0.0.0.0
NODE_ENV=development
APP_URL=http://localhost:8080

# Database (PostgreSQL via Supabase)
DATABASE_URL=postgresql://postgres:[PASSWORD]@db.[PROJECT_REF].supabase.co:5432/postgres?pgbouncer=true

# Supabase Server Auth (Backend)
SUPABASE_URL=https://[PROJECT_REF].supabase.co
SUPABASE_SECRET_KEY=your_supabase_service_role_secret_key

# Supabase Client Auth (Frontend)
VITE_SUPABASE_URL=https://[PROJECT_REF].supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your_supabase_anon_public_key
VITE_SERVER_HOST=http://localhost:8080

# Remote email service boundary (provider credentials are configured only on email-service)
EMAIL_SERVICE_URL=http://localhost:8090
EMAIL_SERVICE_API_SECRET=replace_with_email_service_api_secret
EMAIL_SERVICE_WORKER_SECRET=replace_with_email_service_worker_secret

# ZeptoMail webhook verification remains on CoWatch
ZEPTOMAIL_WEBHOOK_SECRET=replace_with_zeptomail_webhook_secret

# 2-Redis Production Topology (Core+Security and Edge+Metrics)
REDIS_CORE_URL=rediss://default:[PASSWORD]@[CORE_ENDPOINT].upstash.io:6379
REDIS_EDGE_URL=rediss://default:[PASSWORD]@[EDGE_ENDPOINT].upstash.io:6379
# Optional dedicated overrides (omit to share the 2 instances above)
# REDIS_URL=rediss://default:[PASSWORD]@[SECURITY_ENDPOINT].upstash.io:6379
# REDIS_METRICS_URL=rediss://default:[PASSWORD]@[METRICS_ENDPOINT].upstash.io:6379

# Admin Panel CORS allowlist
ADMIN_ORIGINS=https://admin.cowatch.grkone.in

# Optional: Media Infrastructure
YOUTUBE_API_KEY=your_youtube_api_key

```

### 5. Initialize the Database
CoWatch maintains an authoritative standalone bootstrap schema and ordered migrations:
- **Authoritative Bootstrap Schema**: `sql/schema.sql` contains the complete production schema including extensions, tables, row-level security (RLS) policies, and stored procedures.
- **Incremental Migrations**: Located in `sql/migrations/` for schema versioning and incremental updates.

Run `sql/schema.sql` in the Supabase SQL Editor or via the Supabase CLI to bootstrap your database.

### Standalone Email Service

Email delivery runs independently from the CoWatch API. It does not connect directly to PostgreSQL and does not create a second database. CoWatch owns the transactional outbox and exposes authenticated internal endpoints; the remote worker claims and acknowledges jobs over HTTPS.

For local development, run the service in another terminal:

```bash
cd email-service
cp .env.example .env
npm ci
npm run typecheck
npm test
npm start
```

Configure `HOST_API_URL` and `HOST_API_SECRET` on the email service to point to the host application's API and match `EMAIL_SERVICE_WORKER_SECRET`. Configure `EMAIL_SERVICE_API_SECRET` on both sides for CoWatch-to-email-service security alerts. Use separate high-entropy secrets. Configure ZeptoMail Send Mail Tokens, API URL, sender identities, and profile bindings only in the email service environment.

In production, deploy `email-service/` on a separate host, expose it through HTTPS, and set CoWatch's `EMAIL_SERVICE_URL` to that address. Provider webhooks continue to reach CoWatch because delivery and suppression records remain in the CoWatch database.

### 6. Run the Application

Start the backend server:
```bash
npm run dev
```

In a separate terminal, start the frontend client:
```bash
npm run ui
```

Access the application in your browser at `http://localhost:5173`.

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the Express backend server with hot-reload via `tsx watch`. |
| `npm run ui` | Starts the Vite development server for the React frontend. |
| `npm run start` | Runs the production backend entrypoint via `tsx`. |
| `npm run build` | Builds the client production bundle and typechecks the server. |
| `npm run buildReact` | Compiles the React client with Vite and performs client typechecking. |
| `npm run typecheck` | Runs TypeScript static analysis on client code (`src/`). |
| `npm run typecheckServer` | Runs TypeScript static analysis on server code (`server/`). |
| `npm run pm2` | Starts clustered backend workers with PM2. |
| `npm run deploy` | Fetches release branch, resets workspace, and restarts PM2 clusters. |
| `npm run prettier` | Formats the codebase using Prettier. |
| `npm run analyze` | Generates a visual bundle size report using `source-map-explorer`. |
| `npm run db:strip-slashes` | Runs the database utility to clean escaped slashes in room records. |


---

## Test & Verification Suites

CoWatch provides an automated test suite covering contractual invariants, security boundaries, and concurrency safeguards:

```bash
# Domain & Notification Suites
npm run test:domain-events            # Domain event integration (invites, lifecycle, moderation)
npm run test:action-contract          # Canonical action routing contracts and fallback policies
npm run test:notifications            # Notification consistency and SQL template invariants
npm run test:delivery-profiles        # CoWatch notification-to-delivery-profile policy
npm run test:durable-rate-limit       # Sliding-window rate limit durability and sliding recovery

# Email & Outbox Worker Verification
npm run test:provider-contract        # Standalone ZeptoMail provider contract
npm run test:provider-leakage         # Verifies zero provider adapter leakage into domain business logic
npm run test:provider-webhooks        # Webhook payload normalization and auto-suppression verification
npm run test:worker-adversarial       # Outbox worker resilience, backoff, and lease recovery tests
npm run test:webhook-adversarial      # Cryptographic webhook signature and anti-replay tests
npm run test:zeptomail-e2e            # ZeptoMail end-to-end delivery and bounce simulation

# Security & Authorization Matrices
npm run test:gate1-auth               # Gate 1 authentication boundary tests
npm run test:gate3-quota              # Gate 3 concurrency quota and room limit tests
npm run test:auth-matrix              # Role-based authorization matrix across endpoints
npm run test:host-privileges          # Strict host privilege security and non-host boundary tests
npm run test:url-security             # URL-driven access control and parameter injection defense
npm run test:google-verification      # Google OAuth verification flow and metadata sync
npm run test:duplicate-signup-security # Duplicate signup prevention and account race defense
npm run test:age-policy               # Age policy and minor protection validation
npm run test:room-data-boundaries     # Room data isolation and leakage prevention
npm run test:admission                # Participant admission and roster boundary E2E tests

# Client & Navigation Tests
npm run test:state-matrix             # Client UI loading and state machine matrix (24 cases)
npm run test:navigation               # Circular quadrant navigation policy and route rules
npm run test:update-policy            # Client chunk recovery and update notification policy
npx tsx src/utils/hostDelegation.test.ts # Host delegation and owner reclaim unit tests
npx tsx src/utils/mediaPreflight.test.ts # Media preflight green room diagnostic unit tests

# Resilience & Release Certification
npm run test:failure-injection        # Chaos resilience and upstream failure injection
npm run test:quota-concurrency        # Concurrent room quota race tests
npm run test:reports                  # User abuse report submission and verification tests
npm run test:production-surfaces      # Production surface area and route exposure checks
npm run test:integration-certification # End-to-end integration certification suite
npm run test:release-matrix           # Multi-phase release validation matrix
npm run test:smoke                    # Production health smoke test
```

---

## Advanced Configurations

### 1. YouTube Search API
To enable the YouTube search modal inside the media dock:
1. Enable the **YouTube Data API v3** in the Google Cloud Console.
2. Generate an API key and set `YOUTUBE_API_KEY=your_api_key` in `.env`.
3. Restart the server.



### 2. Standalone Package Commands
Each service lives in its own standalone package (`web/`, `admin/`, `server/`, `email-service/`) with no root `package.json`:

```bash
# Build & typecheck
npm --prefix web run build
npm --prefix admin run build
npm --prefix server run build
npm --prefix email-service run typecheck

# Key test suites
node ./server/node_modules/tsx/dist/cli.mjs admin/tests/components.test.ts
node ./server/node_modules/tsx/dist/cli.mjs server/routes/adminRouter.test.ts
node ./server/node_modules/tsx/dist/cli.mjs server/routes/roomConfigRouter.test.ts
node ./server/node_modules/tsx/dist/cli.mjs server/routes/roomLifecycleRouter.test.ts
node ./server/node_modules/tsx/dist/cli.mjs server/utils/roomPasscode.test.ts
```

### 3. Distributed Redis Tiering
Production requires only two Redis instances (and still accepts 3 or 4 separate URLs when configured):
- `REDIS_CORE_URL`: Distributed leases, locks, pub/sub invalidation, and rate limits (shares with Security when `REDIS_URL` is omitted or matches).
- `REDIS_EDGE_URL`: Disposable L2 cache, room presence, and 24–48h hourly API metrics/latency (shares with Metrics when `REDIS_METRICS_URL` is omitted or matches).
- `REDIS_URL` *(optional)*: Dedicated Security / rate-limit Redis instance (must use read-write credentials, never read-only `default_ro`).
- `REDIS_METRICS_URL` *(optional)*: Dedicated Metrics Redis instance.

### 4. Performance & Low-Latency Room Creation
- `POST /createRoom` validates input first and executes platform settings lookup, entitlement resolution, and passcode hashing concurrently via `Promise.all()`.
- Room passcodes use `bcryptjs` cost `10` (existing cost-12 hashes continue verifying transparently).
- Custom auth sessions (`AUTH_ENGINE=custom`) use a bounded 5s in-memory cache with immediate eviction on logout, session revocation, password reset, and account disable.
- The web client navigates to newly created rooms via SPA routing (`history.push`) and uploads custom cover photos asynchronously without blocking entry.

---

## Security & Architecture Principles

1. **Server-Authoritative Control**: Room state, playback permissions, participant capacity, and session life cycles are authoritative on the backend. Client commands are strictly validated and authorized before broadcast.
2. **Strict Host Isolation**: Controls and sensitive information intended solely for the host (such as room passcodes, moderation dialogs, participant kick/ban tools, and room configuration forms) are never delivered to non-host clients and are conditionally excluded from the component tree.
3. **Privacy-Preserving Architecture**: Email suppression lists and bounce tracking store cryptographic SHA-256 hashes rather than plaintext email addresses.
4. **Resilient Outbox Pattern**: Asynchronous side effects (such as transactional emails and notifications) utilize durable PostgreSQL outbox tables with atomic leasing (`FOR UPDATE SKIP LOCKED`) to guarantee at-least-once delivery with zero duplicate processing.

---

## Proprietary & Confidential

Copyright (c) 2024-2026 CoWatch. All rights reserved.

This software, source code, and associated documentation are proprietary and confidential. Unauthorized copying, distribution, public display, reproduction, or modification, via any medium, is strictly prohibited. See [LICENSE](./LICENSE) for details.
