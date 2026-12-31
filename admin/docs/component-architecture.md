# CoWatch Admin — Reusable Component Architecture

This document defines the isolated, zero-dependency reusable component foundation inside `admin/`, built on the approved **Graphite + Burnt Orange** Light/Dark colour system and **horizontal top navigation** (no permanent sidebar).

## 1. Isolation & Dependency Rules

- **100% scoped to `admin/`:** Zero imports from customer `src/`, zero shared frontend workspace packages; minimal runtime dependencies only (`react`, `react-dom`, `react-router-dom`, `lucide-react`, `gsap`).
- **GSAP micro-animations (`admin/src/theme/motion.ts`):** All UI motion uses `gsap` with deterministic `gsap.context()` cleanup and `prefers-reduced-motion: reduce` support (`useEnterAnimation`, `useStaggerChildren`, `useOverlayAnimation`, `useCountUp`).
- **Additional reusable primitives:** `CopyButton`, `KeyboardShortcutHint`, `FilterChip`, `RelativeTime`, `JsonDiffViewer` (`computeJsonDiff`), and keyboard-navigable `CommandPalette`.
- **Zero hardcoded theme colours:** Every component consumes semantic CSS variables from `admin/src/theme/tokens.css` via `.cw-*` classes in `admin/src/theme/components.css`.
- **No direct Supabase / API access in UI components:** Reusable components accept typed data and callbacks only. Backend authorization remains strictly enforced in Express (`server/utils/adminAuth.ts`); `<PermissionGate>` is presentation-only.
- **No native dialogs:** `window.alert`, `window.confirm`, and `window.prompt` are forbidden (enforced by automated static scan in `admin/tests/components.test.ts`).
- **Namespace isolation:** All new styles use the `.cw-*` prefix so existing `admin/src/pages/*` and `admin/src/styles.css` continue compiling cleanly until individual screen mockups are approved.

## 2. Actual Directory Structure

```text
admin/
├── docs/
│   ├── ui-ux-decisions.md          # Approved Graphite + Burnt Orange palette & UX rules
│   └── component-architecture.md   # This document
├── src/
│   ├── theme/
│   │   ├── tokens.css              # Light/Dark semantic tokens, type, spacing, radii, z-index, breakpoints
│   │   ├── components.css          # .cw-* component styles (token-only, zero hardcoded HEX)
│   │   └── ThemeContext.tsx        # Light / Dark / System provider + useTheme() + persistence
│   ├── lib/
│   │   ├── api.ts                  # Typed Bearer fetch wrapper
│   │   ├── supabase.ts             # Auth-only Supabase wrapper (no DB/RPC/Storage)
│   │   └── permissions.ts          # 6-item horizontal nav & quick-search builders (live backend keys)
│   ├── layouts/
│   │   ├── AdminApplicationShell.tsx
│   │   └── index.ts
│   ├── pages/
│   │   └── LoginPage.tsx           # Upgraded to .cw-* foundation (+ existing real-data pages)
│   ├── App.tsx                     # Wired to AdminApplicationShell, ToastProvider, Ctrl+K, /account, /analytics
│   ├── styles.css                  # Legacy variable bridge mapped to Graphite + Burnt Orange tokens
│   └── components/
│       ├── ui/controls.tsx (+ index.ts)
│       ├── navigation/navigation.tsx (+ index.ts)
│       ├── data-display/dataDisplay.tsx (+ index.ts)
│       ├── forms/forms.tsx (+ index.ts)
│       ├── feedback/feedback.tsx (+ index.ts)
│       └── operational/operational.tsx (+ index.ts)
└── tests/
    └── components.test.ts          # Theme, token-parity, isolation, rendering, and validation tests
```

## 3. Design Token & Theme System

- **Files:** `admin/src/theme/tokens.css`, `admin/src/theme/ThemeContext.tsx`, pre-paint `<script>` in `admin/index.html`.
- **Storage key:** `cowatch-admin-theme` (`"light" | "dark" | "system"`).
- **Zero-FOUC boot:** Inline script sets `document.documentElement.dataset.theme` (`"light" | "dark"`) before React mounts.
- **Token parity:** `[data-theme="light"]` and `[data-theme="dark"]` declare the exact same CSS variable set (`--bg-*`, `--text-*`, `--border*`, `--divider`, `--status-*`, `--brand-*`, `--gradient-*`, `--shadow-*`, `--focus-*`).
- **Verified brand tokens:** `--brand-primary: #e1642d`, hover `#d5521d`, active `#bf4716`, deep `#9f3a12`, soft `#fee6db` (light) / `#3a1d12` (dark). Zero violet, purple, or blue brand colours.
- **Other scales:** Typography (`--font-sans`, `--font-mono`, `--text-xs..2xl`), 4px spacing grid (`--space-1..10`), radii (`4px`, `6px`, `8px`, `999px`), layout constants (`--topnav-height: 60px`, `--container-max: 1440px`, `--form-max: 720px`, `--drawer-width: 520px`), z-index (`1..100`), transitions (`120ms`/`180ms`, zeroed under `prefers-reduced-motion: reduce`).

## 4. Component Inventory & Key APIs

### A. Layout & Navigation (`layouts/`, `components/navigation/`)
| Component | Key Props | Responsibility |
| --- | --- | --- |
| `AdminApplicationShell` | `navEntries`, `activePath`, `onNavigate`, `onOpenSearch?`, `notifications?`, `profileMenu?`, `environment?`, `narrow?` | Horizontal sticky top nav + responsive mobile navigation drawer (**no permanent sidebar**) |
| `TopNavigation` | `brandLabel?`, `environment?`, `entries`, `activePath`, `onNavigate`, `onOpenSearch?`, `onOpenMobileMenu?`, `notifications?`, `profileMenu?` | Brand left, permission-filtered links center, search/alerts/profile right |
| `NavigationItem` | `to`, `label`, `end?`, `onClick?` | `NavLink` with Burnt Orange active state & bottom bar |
| `NavigationDropdown` | `label`, `active?`, `items`, `onNavigate?` | Grouped menu dropdown using `Dropdown` |
| `GlobalSearch` | `onOpen` | Compact `Ctrl K` search trigger |
| `NotificationMenu` | `unreadCount?`, `healthState?`, `onViewHealth?`, `children?` | Header operational alerts popover |
| `AdminProfileMenu` | `name`, `email`, `role`, `themePreference`, `onThemeChange`, `onOpenAccount?`, `onSignOut` | Profile header, Light/Dark/System switcher, Account Settings, Sign Out |
| `Breadcrumbs` | `items`, `onNavigate?` | Trail beneath top nav with `aria-current="page"` |
| `PageContainer` | `narrow?`, `children` | Centered `1440px` workspace (`720px` when `narrow`) |
| `PageHeader` | `title`, `subtitle?`, `breadcrumbs?`, `actions?` | Consistent screen header |

### B. UI Controls (`components/ui/`)
`Button` (`primary` | `secondary` | `ghost` | `danger` | `danger-subtle`; `sm`/`md`/`lg`; `loading`), `IconButton` (requires `label`), `Menu`, `Dropdown` (controlled or uncontrolled + Escape/outside-click), `Tabs` (ARIA `tablist` + optional count badge), `SegmentedControl` (ARIA `radiogroup`), `Tooltip`, `Pagination` (`Showing X–Y of Z`, page size selector, boundary clamping), `DateRangePicker` (bounded `min`/`max` date inputs).

### C. Data Display (`components/data-display/`)
`DataTable` (generic `<T>`, loading skeletons, empty slot, selected row, optional toolbar/footer), `TableToolbar` (with `Clear filters` button), `SearchInput` (leading icon + clear button), `FilterDropdown`, `StatusBadge` (`inferStatusTone` helper), `Avatar` (`getInitials` helper + image fallback), `MetricCard` (skeleton-aware, `tabular-nums`), `ChartContainer`, `EmptyState`, `DataSummary` (`<dl>` key-value list).

### D. Forms (`components/forms/`)
`FormField` (`label`, `required`, `hint`, `error` with `role="alert"`), `FormError`, `FormActions`, `TextInput` (`invalid`, `leadingIcon`), `PasswordInput` (accessible show/hide toggle), `Textarea`, `Select`, `MultiSelect`, `Checkbox`, `RadioGroup`, `Switch` (ARIA `role="switch"`).

### E. Feedback & Overlays (`components/feedback/`)
`Modal` (Escape close, backdrop click, `role="dialog"`), `Drawer` (right slide-over, `min(520px, 100vw)`), `ConfirmationDialog` (3-tier safeguard via exported `validateConfirmationInput`: `reversible`, `reason-required`, `typed-confirm`), `ToastProvider` + `useToast` (max 3 visible, `4s` auto-dismiss except persistent `danger`), `Alert`, `LoadingIndicator`, `Skeleton`, `ErrorState` (status code + `Retry`), `ProgressIndicator` (clamped `0–100%`).

### F. Operational (`components/operational/`)
`HealthIndicator` (`healthy`/`degraded`/`down`/`unknown`), `ServiceStatus` (name, health dot, latency `ms`, detail), `ActivityTimeline`, `AuditEvent`, `ReportSummary`, `PermissionGate` (`permission`, `grantedPermissions`, `fallback?`).

## 5. Composition Pattern

```tsx
<ThemeProvider>
  <ToastProvider>
    <AdminApplicationShell navEntries={nav} activePath={path} onNavigate={navigate} environment="PROD">
      <PageHeader title="Users" breadcrumbs={<Breadcrumbs items={crumbs} />} />
      <DataTable
        toolbar={<TableToolbar left={<SearchInput value={q} onChange={setQ} />} />}
        columns={columns}
        rows={rows}
        rowKey={(u) => u.id}
        loading={loading}
        empty={<EmptyState title="No matching users" />}
        footer={<Pagination page={page} pageSize={25} total={total} onPageChange={setPage} />}
      />
    </AdminApplicationShell>
  </ToastProvider>
</ThemeProvider>
```

## 6. Accessibility Conventions

- Uniform `2px solid var(--brand-primary)` `:focus-visible` ring with `2px` offset.
- All icon-only buttons require explicit `label` (`aria-label` + `title`).
- Status badges & health dots always pair colour with explicit text labels.
- Errors use `role="alert"` and `aria-invalid="true"`; modals/drawers use `role="dialog"`, `aria-modal="true"`, Escape close, and initial focus.
- Respects `prefers-reduced-motion: reduce` by zeroing `--transition-*` tokens.

## 7. Testing Conventions

Tests live in `admin/tests/components.test.ts` (outside `admin/src/` so test code is never bundled into Vite builds) and run via:

```bash
npx tsx admin/tests/components.test.ts
```

Coverage includes: theme resolution & token parity, zero-violet/zero-hardcoded-HEX static scans, strict isolation scans, ARIA/variant rendering, boundary clamping, 3-tier confirmation validation, `PermissionGate` exclusion, and horizontal shell rendering.
