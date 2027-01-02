## January 2027

- **Admin Panel Mobile/Tablet Optimization & Motion:** Replaced generic vertical stacking with per-section responsive layouts (2×2 phone KPI grids, horizontal snap-scroll KPI rails, balanced 2-column tablet grids, omitted decorative auth hero blocks at `≤ 900px`, native bottom-sheet drawers and detail panels), redesigned the mobile `Menu` sheet with icon tiles and grouped `More` rows, removed the leftover nav bottom underline bar, and tailored animations via `gsap.matchMedia()` (plus GSAP-animated `Tabs` indicator and `Skeleton` / `PageSkeleton` loading states across all admin pages).
- **Modal & Overlay Accessibility Isolation:** Portaled `Modal`, `Drawer`, `ToastProvider`, and mobile `ResponsiveDetailPanel` sheets to `document.body` with stack-managed `#root` `inert` + `aria-hidden` locking, keyboard focus trapping, topmost `Escape` dismissal, drag-safe backdrop close, focus restoration, and `overscroll-behavior: contain` scroll containment.
- **Settings Isolation (Admin & API):** Separated super-admin **Platform Settings** (`/settings`, `GET /api/admin/settings` gated by `access:manage`, under `More`) from personal **Account Settings** (`/account`, `GET /api/admin/account/settings` and `DELETE /api/admin/account/sessions/:sessionId`, exclusively under the Profile menu).
- **2-Redis Topology & Redis-First Caching:** Consolidated production support to 2 shared Redis connections (`REDIS_CORE_URL` for Core+Security, `REDIS_EDGE_URL` for Edge+Metrics; optional dedicated overrides retained), wired Redis-first reads (`L1 → Redis Edge → PostgreSQL`) for admin overview/analytics/moderation/health and room entitlements, and added DB-first multi-alias cache invalidation across room mutations.
- **Live Redis Health Probes & Real Container Metrics:** Replaced static Redis status readings in `/api/admin/system/health` with live deduplicated `PING` latency probes and dynamic 2-Redis/4-Redis service cards across `OverviewPage` and `SystemPage`, alongside container-accurate cgroup CPU/memory/heap readings and Redis-persisted 24h API traffic/latency metrics.
- **Faster Room Creation & Custom Session Cache:** Parallelized `getPlatformSettings`, `resolve_account_entitlement`, and `hashRoomPasscode` in `POST /createRoom`, reduced room passcode `bcryptjs` cost from `12` to `10`, added a bounded 5s invalidated custom-session cache in `supabase.ts`/`repository.ts`, and switched `Create.tsx` to SPA navigation (`history.push`) with async cover uploads.
- **Admin Update Detection Fix:** Fixed the `AdminUpdateIndicator` `useEffect` dependency loop, added `window.focus` and forced reconnect checks, and added `CDN-Cache-Control: no-store` / `Vercel-CDN-Cache-Control: no-store` for `/version.json` in `admin/vercel.json`.

## August 2026

- **Rebranded as CoWatch:** Completely rebranded the application from WatchParty to CoWatch.
- **Supabase Migration:** Fully migrated backend authentication from Firebase/Discord to Supabase Auth.
- **Midnight Violet Design System:** Overhauled the entire UI with a modern, high-contrast SaaS-style theme (Midnight Violet).
- **Landing Page Redesign:** Rebuilt the landing page (`Home.tsx`) and Footer with responsive Mantine grids, native CSS design tokens, and a clean typography hierarchy.
- **Self-Hosted Avatars:** Removed third-party tracking avatars (Gravatar, Facebook).
- **Custom Profile Pictures:** Implemented a new profile picture upload feature utilizing a secure Supabase Storage bucket with strict Row Level Security (RLS).
- **Accessibility Improvements:** Added strict respect for `@media (prefers-reduced-motion: reduce)` globally.

## April 2023

- Added support for looping the same video
- Player now shows the buffered/downloaded ranges of video available
- Added a 3x speed playback option
- HLS/m3u8 live vs. non-live streams are now handled properly
- Improved HLS playback experience on Safari and Android Chrome
- Pasting Reddit links with video media is now supported
- Twitch links (streams and VODs) are now supported
