# CoWatch Admin — Screen State Specification

Every data-driven page must implement all **12 standard states** using reusable components from `admin/src/components/` rather than separate routes.

| # | State | Trigger | Reusable Component |
| --- | --- | --- | --- |
| 1 | **Initial loading** | First fetch in flight | `Skeleton`, `LoadingIndicator` |
| 2 | **Populated** | `200` with records | `DataTable`, `MetricCard`, `DataSummary`, `Pagination` |
| 3 | **Empty** | `200` with `0` rows (no filters) | `EmptyState` + primary CTA if permitted |
| 4 | **No search results** | `200` with `0` rows (filters active) | `EmptyState` + `TableToolbar` `Clear filters` |
| 5 | **Request failure** | Network / `5xx` failure | `ErrorState` with status code + `Retry` |
| 6 | **Partial data** | One dependency degraded/down | Healthy sections render; affected section shows `HealthIndicator` / `Alert` |
| 7 | **Permission denied** | `403` / unauthorized direct URL | `Alert tone="warning"` + `PermissionGate` (nav item hidden) |
| 8 | **Session expired** | `401` during session | Redirect `/login?reason=expired&next=...` (`AUTH-007`) + `OVR-012` warning |
| 9 | **Form validation failure** | Invalid/missing submit input | `FormField` inline error (`role="alert"`, `aria-invalid="true"`) + `FormError` |
| 10 | **Operation successful** | `2xx` mutation | Close dialog, `Toast` (`success`, `4s`), refetch view |
| 11 | **Operation failed** | `4xx` / `5xx` mutation | Keep dialog open, `FormError` / persistent `Toast` (`danger`) |
| 12 | **Pending confirmation** | Destructive/high-impact action | `ConfirmationDialog` (`reversible` / `reason-required` / `typed-confirm`) |

## Key Module Rules
- **`MOD-002` / Feedback triage:** Surface `409 Conflict` with reload-latest action.
- **`ACL-001`:** Surface `409 Conflict` when blocking demotion/revocation of the last active `super_admin`.
- **`MAIL-001..005`:** Display info notice that bounce webhook tracking (`MAIL-006`) is disabled.
- **`AUD-001..003`:** Strictly read-only — zero edit/delete controls in any state.
- **`SYS-001..008`:** Distinguish `configured: false` (`degraded`) from `unreachable` (`down`), and `STUN-only` (`warning`) from `relay ready` (`healthy`).
- **Dirty form navigation:** Show `OVR-013` custom unsaved-changes dialog (never native browser prompt).
