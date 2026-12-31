# CoWatch Platform Admin Panel — Phase 0 UI/UX Decisions

**Status:** Approved colour system & horizontal navigation architecture (**Graphite + Burnt Orange**).  
**Scope:** Complete design direction, colour system (Light & Dark themes), semantic token definitions, horizontal navigation rules, component colour usage, accessibility rules, interaction standards, and screen inventory for the standalone `admin/` application.  
**Phase boundary:** Design decision document only — no application code, customer-facing UI, API contracts, database schemas, or infrastructure are modified in this phase.

> **Supersedes notice:** Replaces the earlier Midnight Violet palette and permanent-sidebar draft (including the initial visual section in `admin/docs/07-ui-ux-specification.md`, which will be synchronized after screen mockups are approved).

---

## 1. Visual Identity & Brand Rules

**Final design identity: Graphite + Burnt Orange.**

- Neutral graphite foundation with **Burnt Orange** as the sole primary brand accent.
- **No violet or purple** anywhere in the UI.
- **No blue brand accents** (Information semantic colour `#0EA5E9` / `#06B6D4` is reserved strictly for informational status/alerts, never branding, CTAs, links, or navigation).
- **No blue or violet gradients.**
- **Identical brand colours** are used across both Light and Dark themes.
- **Semantic colours remain independent** of brand colours.
- Hairline borders and tonal surface steps establish hierarchy; avoid heavy drop shadows, glassmorphism, and repetitive card-heavy layouts.

### 1.1 Brand Tokens (Shared Across Both Themes)

| Token Name | CSS Variable | HEX | Usage |
| --- | --- | --- | --- |
| Primary | `--brand-primary` | `#E1642D` | Primary buttons, active indicators, focus accents, key highlights |
| Primary Hover | `--brand-primary-hover` | `#D5521D` | Hover state on primary controls |
| Primary Active | `--brand-primary-active` | `#BF4716` | Pressed/active state; high-contrast brand text on light surfaces |
| Primary Deep | `--brand-primary-deep` | `#9F3A12` | High-contrast small links/labels on light surfaces, dark gradient stop |
| Primary Soft (Light) | `--brand-primary-soft` *(light)* | `#FEE6DB` | Selected nav pill, subtle highlights, light surface tint |
| Primary Soft (Dark) | `--brand-primary-soft` *(dark)* | `#3A1D12` | Selected nav pill, subtle highlights, dark surface tint |

---

## 2. Complete Theme Palettes

Both themes expose the **exact same semantic CSS variable names** under `[data-theme="light"]` and `[data-theme="dark"]`.

### 2.1 Light Theme Palette

| Category | Token Name | CSS Variable | HEX |
| --- | --- | --- | --- |
| Background | Canvas | `--bg-canvas` | `#F8FAFC` |
| Background | Surface | `--bg-surface` | `#FFFFFF` |
| Background | Card | `--bg-card` | `#FFFFFF` |
| Background | Elevated | `--bg-elevated` | `#F1F5F9` |
| Background | Hover Surface | `--bg-hover` | `#E9EEF4` |
| Background | Disabled Surface | `--bg-disabled` | `#F3F4F6` |
| Typography | Heading | `--text-heading` | `#0F172A` |
| Typography | Primary Text | `--text-primary` | `#334155` |
| Typography | Secondary Text | `--text-secondary` | `#475569` |
| Typography | Muted Text | `--text-muted` | `#64748B` |
| Typography | Disabled Text | `--text-disabled` | `#94A3B8` |
| Typography | Inverse Text | `--text-inverse` | `#FFFFFF` |
| Border | Border | `--border` | `#DCE3EB` |
| Border | Border Hover | `--border-hover` | `#C9D5E2` |
| Border | Divider | `--divider` | `#E5EAF0` |
| Border | Input Border | `--border-input` | `#D1D9E0` |

### 2.2 Dark Theme Palette

| Category | Token Name | CSS Variable | HEX |
| --- | --- | --- | --- |
| Background | Canvas | `--bg-canvas` | `#0F1115` |
| Background | Surface | `--bg-surface` | `#16181D` |
| Background | Card | `--bg-card` | `#1D2026` |
| Background | Elevated | `--bg-elevated` | `#252A31` |
| Background | Hover Surface | `--bg-hover` | `#2B3139` |
| Background | Disabled Surface | `--bg-disabled` | `#20242A` |
| Typography | Heading | `--text-heading` | `#F8FAFC` |
| Typography | Primary Text | `--text-primary` | `#D1D5DB` |
| Typography | Secondary Text | `--text-secondary` | `#B3BAC5` |
| Typography | Muted Text | `--text-muted` | `#94A3B8` |
| Typography | Disabled Text | `--text-disabled` | `#64748B` |
| Typography | Inverse Text | `--text-inverse` | `#0F1115` |
| Border | Border | `--border` | `#374049` |
| Border | Border Hover | `--border-hover` | `#45515E` |
| Border | Divider | `--divider` | `#2B3139` |
| Border | Input Border | `--border-input` | `#3F4852` |

### 2.3 Semantic Status Tokens

| Purpose | FG Variable | BG Variable | Light FG | Light BG | Dark FG | Dark BG |
| --- | --- | --- | --- | --- | --- | --- |
| Success | `--status-success-fg` | `--status-success-bg` | `#16A34A` | `#DCFCE7` | `#22C55E` | `#123522` |
| Warning | `--status-warning-fg` | `--status-warning-bg` | `#D97706` | `#FEF3C7` | `#F59E0B` | `#3A2A12` |
| Danger | `--status-danger-fg` | `--status-danger-bg` | `#DC2626` | `#FEE2E2` | `#EF4444` | `#3B191B` |
| Information | `--status-info-fg` | `--status-info-bg` | `#0EA5E9` | `#E0F2FE` | `#06B6D4` | `#12313A` |
| Neutral | `--status-neutral-fg` | `--status-neutral-bg` | `#6B7280` | `#F3F4F6` | `#9CA3AF` | `#252A31` |

### 2.4 Data Visualisation Tokens (Multi-Series Charts Only)

Never use these as navigation, brand, or primary button colours:

| Token | CSS Variable | HEX |
| --- | --- | --- |
| Teal | `--viz-teal` | `#14B8A6` |
| Lime | `--viz-lime` | `#84CC16` |
| Amber | `--viz-amber` | `#F59E0B` |
| Pink | `--viz-pink` | `#FB7185` |
| Fuchsia | `--viz-fuchsia` | `#EC4899` |

### 2.5 Optional Restrained Gradients

Avoid gradients in tables, standard cards, and navigation bars. Use only where intentional emphasis fits:

| Token | Light Theme | Dark Theme |
| --- | --- | --- |
| `--gradient-primary` | `linear-gradient(135deg, #E1642D, #BF4716)` | `linear-gradient(135deg, #E1642D, #9F3A12)` |
| `--gradient-surface` | `linear-gradient(180deg, #FFF7ED, #FEE6DB)` | `linear-gradient(180deg, #16181D, #1D2026)` |

---

## 3. Theme Behaviour & Token Requirements

1. **Identical semantic token names:** Components consume only semantic variables (`--bg-*`, `--text-*`, `--border*`, `--divider`, `--brand-*`, `--status-*`, `--focus-ring`) — never raw HEX values or theme-conditional branches.
2. **Full theme switching:** Supports `light`, `dark`, and `system` (respects `prefers-color-scheme` and existing CoWatch appearance preference patterns without introducing an unnecessary separate theme framework).
3. **Complete surface swap:** Switching themes updates canvas, surfaces, cards, elevated regions, borders, dividers, typography, and semantic foreground/background pairs simultaneously.
4. **Zero-FOUC boot:** Apply `data-theme="light" | "dark"` to `<html>` before first paint using persisted preference or OS preference.
5. **Brand consistency:** Burnt Orange brand tokens stay identical in both themes (`--brand-primary-soft` swaps to `#FEE6DB` in light / `#3A1D12` in dark).
6. **Complete interactive state tokens:**
   - *Hover:* Surfaces step to `--bg-hover`, borders to `--border-hover`, primary button to `--brand-primary-hover`.
   - *Active / Pressed:* Primary control shifts to `--brand-primary-active`.
   - *Focus:* `--focus-ring` = `2px solid var(--brand-primary)` with `2px` offset (`--bg-surface`).
   - *Disabled:* `--bg-disabled` background, `--text-disabled` label, `--divider` border, `cursor: not-allowed`.
   - *Selected:* `--brand-primary-soft` background with `--brand-primary-deep` (light) or `#F8FAFC` / `--brand-primary` indicator (dark).
   - *Validation:* Error inputs use `--status-danger-fg` border + `--status-danger-bg` subtle tint/helper; valid state uses `--status-success-fg`.
7. **Controls placement:** Compact theme toggle (Light / Dark / System) in the top-right administrator menu and full appearance selector in Account Settings (`/account`).

---

## 4. Navigation Design (Horizontal Top Navigation — No Permanent Sidebar)

**No permanent sidebar on any breakpoint.**

### 4.1 Desktop Layout (`>= 1024px`)
Single sticky horizontal header (`60px` height) on `--bg-surface` with `1px solid var(--divider)` bottom border:
- **Left:** CoWatch branding — geometric `CW` mark on `--brand-primary` (`#E1642D`) + `CoWatch` wordmark + compact `ADMIN` pill (`--brand-primary-soft` bg, high-contrast burnt-orange label). Optional `PROD` / `STAGING` environment badge.
- **Center:** Primary horizontal navigation links (permission-filtered — unauthorized destinations excluded from rendering, never disabled):
  - `Overview`
  - `Users`
  - `Rooms`
  - `Moderation ▾` *(Abuse Reports, Feedback Triage, Room Bans)*
  - `Subscriptions ▾` *(Plans, Account Entitlements)*
  - `Operations ▾` *(Announcements, Broadcasts, Email Outbox, Email Suppressions, System Health, Audit Logs)*
  - `Access` *(Access Control — `super_admin` only)*
- **Right:**
  - Global search trigger (`Ctrl/Cmd+K`)
  - Notifications / operational alerts indicator
  - Administrator menu (theme switcher, Account Settings `/account`, Sign Out)

### 4.2 Navigation Colour Rules
- Header surface: `--bg-surface`, bottom divider: `--divider`.
- Default nav item: `--text-secondary`; hover: `--text-heading` on `--bg-hover`.
- Active nav item: **Burnt Orange** — `--brand-primary-soft` background with `2px` bottom indicator in `--brand-primary` (`#E1642D`) and `--brand-primary-deep` (light) / `--text-heading` (dark) text.
- Dropdown menus: `--bg-card`, `1px solid var(--border)`, subtle floating shadow only; active submenu item uses `--brand-primary-soft`.
- **Zero blue or violet states** anywhere in nav, dropdowns, badges, or focus rings.

### 4.3 Breadcrumbs & Responsive Behaviour
- **Breadcrumbs:** Placed directly beneath the top bar inside the workspace header on nested/detail routes (`Moderation / Abuse Reports`, `Users / <short-id>` with copy button).
- **Tablet (`768px–1023px`):** Center links tighten spacing; lower-frequency groups fold into `More ▾` dropdown; search collapses to icon button.
- **Mobile (`< 768px`):** Top bar shows brand mark (left) + search/alerts/menu icons (right). Tapping menu opens a clean slide-over navigation sheet inheriting active theme surfaces and burnt-orange active indicators.

---

## 5. Typography, Iconography & Spacing

- **UI font:** `Inter`, system fallback (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`).
- **Monospace font:** `JetBrains Mono`, `ui-monospace`, monospace (UUIDs, room codes, hashes, IPs, JSON diffs, raw timestamps).
- **Scale:** Page title `20px/600` (`--text-heading`, `-0.02em`), section heading `14px/600`, body/table `13.5px/400` (`--text-primary`), table header `11.5px/600` uppercase (`--text-muted`, `+0.04em`), KPI figure `24px/600` (`tabular-nums`).
- **Icons:** `lucide-react`, uniform `1.75px` stroke (`16px` nav/buttons, `14px` inline actions, `20px` empty states).
- **Spacing & width:** `4px` base grid; workspace `max-width: 1440px`, centered with `24px` desktop / `16px` mobile padding; full-width tables/logs; `720px` cap for forms/settings/prose.
- **Radii:** `8px` panels/cards/modals, `6px` buttons/inputs/dropdowns, `999px` status dots & pills.

---

## 6. Component Colour Usage Matrix

| Component | Background | Text / Icon | Border | Notes |
| --- | --- | --- | --- | --- |
| Primary Button | `--brand-primary` *(hover `--brand-primary-hover`, active `--brand-primary-active`)* | `#FFFFFF` (bold/semibold `>= 13.5px`) | none | Burnt Orange fill only; use `--brand-primary-active` (`#BF4716`) when small regular-weight text needs `>= 4.5:1` contrast |
| Secondary Button | `--bg-surface` *(hover `--bg-hover`)* | `--text-primary` | `--border` *(hover `--border-hover`)* | Standard neutral action |
| Ghost / Icon Button | transparent *(hover `--bg-hover`)* | `--text-secondary` *(hover `--text-heading`)* | none | Toolbar, copy, dismiss |
| Destructive Button | `--status-danger-fg` *(subtle variant `--status-danger-bg`)* | `#FFFFFF` *(subtle `--status-danger-fg`)* | none / `--status-danger-fg` | Tier 2/3 confirmations |
| Text Input / Select | `--bg-input` | `--text-primary` *(placeholder `--text-muted`)* | `--border-input` *(focus `--brand-primary`)* | Invalid state uses `--status-danger-fg` |
| Data Table | Header `--bg-elevated`, rows `--bg-card` *(hover `--bg-hover`)* | `--text-muted` headers, `--text-primary` cells | `--divider` row lines, `--border` outer | Selected row uses `--brand-primary-soft` tint |
| Card / Panel | `--bg-card` | `--text-heading` title, `--text-secondary` body | `--border` | Flat — no drop shadow |
| Drawer / Modal | `--bg-card` | `--text-heading` / `--text-primary` | `--border` | Restrained elevation shadow only |
| Status Badges | `--status-*-bg` | `--status-*-fg` | none or subtle matching border | Always pair with clear text label (never colour alone) |
| Active Tab / Pill | `--brand-primary-soft` | Light `--brand-primary-deep` / Dark `#F8FAFC` | `--brand-primary` underline/accent | Consistent Burnt Orange identity |
| Toasts | `--bg-elevated` | `--text-primary` + semantic left accent/icon | `--border` | Max 3 visible; errors persist until dismissed |

---

## 7. Accessibility Requirements

- **Text contrast:** Target **WCAG 2.1 AA (`>= 4.5:1`)** for normal body/table/link text and **`>= 3:1`** for large text, icons, borders, and UI component boundaries in **both** themes.
  - *Important Burnt Orange pairing note:* `#E1642D` on `#FFFFFF` is ~`3.3:1` (passes UI indicators/borders/large text, not small regular-weight body links). On Light theme surfaces, small inline burnt-orange text links and active nav labels use `--brand-primary-active` (`#BF4716`) or `--brand-primary-deep` (`#9F3A12`), and white button labels on `--brand-primary` use `600` weight or `--brand-primary-active` fill when needed to stay crisp and readable.
  - On Dark theme `#16181D` / `#1D2026`, `#E1642D` passes `>= 4.5:1` for interactive indicators and bright labels.
- **Non-colour cues:** Status badges, validation errors, and chart series always pair colour with explicit text labels, icons, or tooltips.
- **Keyboard focus:** Every interactive element displays a visible `2px solid var(--brand-primary)` `:focus-visible` ring with `2px` offset (`--bg-surface`).
- **Keyboard navigation:** `Ctrl/Cmd+K` global search, `/` focuses active table search, `Esc` closes active dropdown/drawer/modal, `Tab` focus trap inside modals/drawers, arrow navigation in horizontal dropdown menus.
- **Motion:** Respect `prefers-reduced-motion: reduce`; use `gsap` with proper React cleanup where subtle transitions aid comprehension.
- **Zero native dialogs:** No `window.alert`, `window.confirm`, or `window.prompt`.

---

## 8. Interaction Standards

- **Tables:** Compact `40px` rows, `tabular-nums`, `300ms` debounced search, filter chips + `Clear filters`, URL-synced query params (`q`, `status`, `sort`, `page`, `pageSize`), server pagination (`25 / 50 / 100`).
- **Forms:** Labels above inputs, inline errors (`aria-invalid`), submit disabled only while in-flight, custom unsaved-changes confirm on dirty close.
- **Drawers vs Modals:** Right-side drawer (`480–560px`) for inspection (`User Detail`, `Room Detail`, `Audit Diff`, `Email Job Payload`); centered modal (`420–560px`) for focused mutations & confirmations.
- **Required view states:** Skeleton loading, clear empty state + CTA, inline error banner + status + Retry, dedicated `403` permission-denied state.
- **3-Tier destructive safeguards:**
  - *Tier 1 (reversible):* Custom confirm modal + optional reason.
  - *Tier 2 (high impact):* Custom confirm modal + mandatory reason (`min 5 chars`).
  - *Tier 3 (critical — all-user broadcast, demote/revoke `super_admin`):* Mandatory reason + explicit typed confirmation.

---

## 9. Screen Architecture (21 Unbundled Screens)

| Group | # | Screen | Route | Primary Layout |
| --- | --- | --- | --- | --- |
| Auth | 01 | Admin Sign In | `/login` | Centered auth card (+ corner theme switch) |
| Auth | 02 | Access Denied | `/access-denied` | Centered `403` panel + Sign Out |
| Auth | 03 | Session Expired | *(inline/redirect)* | Re-auth notice preserving return URL |
| Core | 04 | Platform Overview | `/` | Operational pulse strip + alerts + recent audit + active rooms |
| Platform | 05 | Users List | `/users` | Filterable data table |
| Platform | 06 | User Detail | `/users/:id` | URL-addressable right drawer (`full-width` mobile) |
| Platform | 07 | Rooms List | `/rooms` | Filterable data table |
| Platform | 08 | Room Detail | `/rooms/:id` | URL-addressable right drawer (`full-width` mobile) |
| Platform | 09 | Subscriptions & Plans | `/subscriptions` | Side-by-side plan matrix (`free` / `premium`, no billing) |
| Platform | 10 | Account Entitlements | `/subscriptions/accounts` | Overrides table + 5-override modal |
| Safety | 11 | Abuse Reports | `/moderation/reports` | Queue table + resolution drawer |
| Safety | 12 | Feedback Triage | `/moderation/feedback` | Metrics strip + queue (`409`-safe workflow) |
| Safety | 13 | Room Bans | `/moderation/bans` | Active bans table + unban modal |
| Comms | 14 | Announcements | `/announcements` | List + create/edit modal + banner preview |
| Comms | 15 | Notification Broadcast | `/broadcasts` | Focused composer (`720px`) + Tier 3 confirm |
| Ops | 16 | Email Outbox | `/emails/outbox` | Status counts + job table + payload drawer + Retry |
| Ops | 17 | Email Suppressions | `/emails/suppressions` | Hash table + remove modal *(webhooks-disabled notice)* |
| Ops | 18 | System Health | `/system` | Service matrix (API, DB/`pg_cron`, Redis, `email-service`, TURN) |
| Ops | 19 | Audit Logs | `/audit-logs` | Immutable table + JSON diff drawer |
| Admin | 20 | Access Control | `/access` | `admin_members` table + Grant/Edit/Revoke + RBAC matrix |
| Account | 21 | Admin Account Settings | `/account` | Own profile, role/permissions, theme selector (`System`/`Dark`/`Light`), session info, Sign Out |

---

## 10. Approval Status
- [x] Final Colour System (**Graphite + Burnt Orange**, Light & Dark, no violet / no blue branding) — **Approved**
- [x] Theme switching (`Light` / `Dark` / `System`, identical semantic tokens) — **Approved**
- [x] Horizontal top navigation (**no permanent sidebar**) — **Approved**
- [x] Reusable component foundation (`admin/src/components/`, `admin/src/theme/`, `admin/src/layouts/`) — documented in [component-architecture.md](./component-architecture.md)
- [ ] Review complete document → Proceed to **individual screen mockups (starting with Screen 01: Admin Sign In)**
