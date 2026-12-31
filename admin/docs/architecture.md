# CoWatch Admin — Application Architecture

## 1. Verified Repository Layout

The customer app lives at the **repository root** (`src/`, `package.json`, `vite.config.ts`) — not under `web/` — to preserve existing Vercel builds, CI workflows, and the no-delete repository rule.

```text
/
├── src/                # Existing customer React 18 / Vite 7 SPA (untouched)
├── admin/              # Independent Admin Panel SPA (zero shared frontend code)
│   ├── docs/           # All Admin Panel documentation
│   ├── src/
│   │   ├── theme/      # tokens.css, components.css, ThemeContext.tsx
│   │   ├── layouts/    # AdminApplicationShell.tsx (horizontal pill nav)
│   │   ├── components/ # ui, navigation, data-display, forms, feedback, operational (+ legacy Layout/Ui)
│   │   ├── context/    # AuthContext.tsx
│   │   ├── lib/        # api.ts, supabase.ts (auth-only), permissions.ts
│   │   ├── pages/      # LoginPage + existing real-data route modules
│   │   ├── App.tsx     # Routing, Protected gates, Ctrl+K quick nav, logout confirm
│   │   └── main.tsx    # ThemeProvider -> BrowserRouter -> AuthProvider -> App
│   ├── tests/          # components.test.ts (node:assert + SSR + static isolation scans)
│   ├── package.json    # Independent manifest (86 pkgs, 0 vulnerabilities)
│   ├── tsconfig.json
│   ├── vite.config.ts  # Dev port 5174, preview port 4174
│   └── vercel.json     # Independent deployment & security headers
├── server/             # Authoritative Express 5 + Socket.IO 4 API
└── email-service/      # Standalone ZeptoMail delivery worker
```

## 2. Isolation & Reuse Boundaries
- **Zero shared frontend code:** `admin/` imports nothing from `../src` or root `node_modules`.
- **Reused infrastructure only:** Existing Express API (`server/routes/adminRouter.ts`, `server/routes/operatorRouter.ts`), existing Supabase PostgreSQL 17.12 (`ymsgibplkzuxicwfhefw`), existing Supabase Auth, existing Redis, and existing `email-service` (ZeptoMail).
- **Zero new infrastructure:** No separate admin backend, DB, Redis, or auth provider.

## 3. Styling & Theme Architecture
- **Tokens (`admin/src/theme/tokens.css`):** Complete **Graphite + Burnt Orange** palette with identical semantic CSS variables across `[data-theme="light"]` and `[data-theme="dark"]` (plus `system` via `prefers-color-scheme`). Zero violet, purple, or blue brand accents.
- **Zero-FOUC boot:** Synchronous inline script in `admin/index.html` applies `data-theme` from `localStorage("cowatch-admin-theme")` before React mounts.
- **Legacy bridge (`admin/src/styles.css`):** Maps legacy page class variables directly onto the new semantic tokens so **zero violet colors remain** and existing pages respect Light and Dark themes immediately.

## 4. Navigation & Routing
- Sticky `60px` **horizontal pill-style top navigation** (`Overview · Users · Rooms · Moderation · Analytics · More`), brand left, search/alerts/profile right, **no permanent sidebar**.
- Mobile (`<768px`) collapses primary links into a themed slide-over navigation sheet.
- `Ctrl/Cmd+K` opens a permitted-destinations quick-navigation modal (zero fake search results).
