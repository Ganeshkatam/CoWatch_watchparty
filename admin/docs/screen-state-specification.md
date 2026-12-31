# CoWatch Admin — Screen State Specification

Defines the 11 standard states required across screens so reusable components handle them consistently without inventing duplicate pages.

## 1. Universal State Matrix

| # | State | Trigger | Required Presentation (Reusable Component) | User Recovery / Next Action |
| --- | --- | --- | --- | --- |
| 1 | **Initial Loading** | First fetch in flight | Geometry-matched `<Skeleton>` rows inside `<DataTable>` / `<MetricCard>` (no blank screen) | Automatic on response |
| 2 | **Populated** | `200` with `rows.length > 0` | Full interactive table/cards + URL-synced filters + `<Pagination>` | Inspect, filter, act |
| 3 | **Empty (No Data)** | `200` with `total === 0` and no active filters | `<EmptyState>` explaining zero records yet + primary create/action CTA if permitted | Create item or check later |
| 4 | **Search / Filter Empty** | `200` with `total === 0` and active filters | `<EmptyState>` `"No results match your filters"` + `Clear filters` button | Reset query/filters |
| 5 | **API Failure** | `5xx`, timeout, or network error | `<ErrorState>` showing message, HTTP status code, and `Retry` button | Click `Retry` |
| 6 | **Permission Denied (`403`)** | Missing RBAC permission or direct URL to unauthorized route | `<Alert tone="warning">` naming required permission (nav link itself is hidden) | Return to `/` or switch account |
| 7 | **Expired Session (`401`)** | Token invalid/expired/revoked during session | Redirect to `/login?reason=expired&next=...` with `<Alert tone="warning">` | Re-authenticate; restores `next` |
| 8 | **Partial Data** | One dependency fails while others succeed (e.g., Redis down on `/system` or `/overview`) | Render healthy cards normally; mark failed section `degraded` / `down` with `<HealthIndicator>` | Manual `Refresh` |
| 9 | **Form Validation Error** | Missing/invalid input on submit | Inline `<FormField error="...">` (`role="alert"`, `aria-invalid="true"`); submit stays enabled except while in-flight | Fix highlighted fields |
| 10 | **Successful Operation** | Mutation returns `2xx` | Close dialog (if applicable), push `<Toast tone="success">` (`4s` auto-dismiss), refetch parent view | Continue working |
| 11 | **Destructive Confirmation** | Reversible / high-impact / critical mutation | `<ConfirmationDialog>` (`reversible`, `reason-required`, or `typed-confirm`) — zero native browser dialogs | Cancel or confirm |

## 2. Screen-Specific State Notes

- **`DASH-001` (Overview):** Must gracefully display `Partial Data` if Redis, `email-service`, or TURN is unreachable without failing the whole page.
- **`USER-001` / `ROOM-001`:** Keep directory mounted behind `USER-003` / `ROOM-005` drawer; drawer errors render inside the drawer without wiping directory state.
- **`MOD-004` (Feedback Triage):** Explicitly handle **`409 Conflict`** (optimistic concurrency mismatch) with an inline warning toast + `Reload latest` button.
- **`EMAIL-001` / `EMAIL-005`:** Display persistent informational `<Alert tone="info">` noting bounce webhook tracking is intentionally disabled (`ZEPTOMAIL_WEBHOOK_SECRET` unset).
- **`AUD-001` / `AUD-002`:** Strictly read-only — never render edit, delete, or retry buttons in any state.
- **`ACC-001`:** Explicitly surface **`409 Conflict`** when attempting to demote or revoke the last active `super_admin`.
- **`SYS-001`:** Clearly differentiate `configured: false` (`degraded`) from `unreachable` (`down`) for `email-service`, and `STUN-only` (`warning`) from `TURN relay ready` (`healthy`).
- **`PROF-001`:** Show saved theme mode (`Light` / `Dark` / `System`) accurately even when API is offline.

## 3. Reusable Component Mapping

All states above map directly to the foundation built in `admin/src/components/` (documented in [component-architecture.md](./component-architecture.md)):
- Loading → `Skeleton`, `LoadingIndicator`, `Button loading`
- Empty → `EmptyState` + `TableToolbar` (`Clear filters`)
- Errors → `ErrorState`, `FormError`, `Alert` (`role="alert"`)
- Success / notices → `ToastProvider` + `useToast`
- Authorization → `PermissionGate` (presentation only; backend enforces)
- Confirmations → `ConfirmationDialog` (`reversible` / `reason-required` / `typed-confirm`)
- Health / partial → `HealthIndicator`, `ServiceStatus`, `StatusBadge`
