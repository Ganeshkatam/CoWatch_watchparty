import React from "react";
import { Inbox, Minus, Search, TrendingDown, TrendingUp, X } from "lucide-react";
import { useCountUp } from "../../theme/motion";
import { Button, IconButton } from "../ui/controls";
import { Skeleton } from "../feedback/feedback";

/* ── StatusBadge ─────────────────────────────────────────────────────────── */
export type BadgeTone = "success" | "warning" | "danger" | "info" | "neutral" | "brand";

export function inferStatusTone(value: string | null | undefined): BadgeTone {
  const v = (value || "").trim().toLowerCase();
  if (["active", "healthy", "ready", "sent", "resolved", "actioned", "enabled", "verified", "delivered", "ok"].includes(v)) {
    return "success";
  }
  if (["pending", "investigating", "inactive", "reviewed", "stun_only", "degraded", "processing", "warning"].includes(v)) {
    return "warning";
  }
  if (["failed", "expired", "banned", "suspended", "critical", "unreachable", "bounced", "disabled", "revoked", "down"].includes(v)) {
    return "danger";
  }
  if (["ended", "dismissed", "new", "info", "scheduled", "maintenance"].includes(v)) {
    return "info";
  }
  if (["super_admin", "moderator", "support", "analyst", "premium"].includes(v)) {
    return "brand";
  }
  return "neutral";
}

export interface StatusBadgeProps {
  value: string | null | undefined;
  tone?: BadgeTone;
  label?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ value, tone, label }) => {
  const resolvedTone = tone ?? inferStatusTone(value);
  return <span className={`cw-badge cw-badge-${resolvedTone}`}>{label ?? value ?? "—"}</span>;
};

/* ── Avatar ──────────────────────────────────────────────────────────────── */
export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: "sm" | "md" | "lg";
}

export function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
}

export const Avatar: React.FC<AvatarProps> = ({ name, src, size = "md" }) => (
  <span className={`cw-avatar cw-avatar-${size}`} aria-label={name} title={name}>
    {src ? <img src={src} alt={name} /> : getInitials(name)}
  </span>
);

/* ── SearchInput & FilterDropdown & TableToolbar ─────────────────────────── */
export interface SearchInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  inputRef?: React.RefObject<HTMLInputElement>;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder = "Search...",
  ariaLabel = "Search",
  inputRef,
}) => (
  <div className="cw-input-group" style={{ minWidth: 220, flex: "1 1 240px", maxWidth: 360 }}>
    <span className="cw-input-lead" aria-hidden="true">
      <Search size={14} />
    </span>
    <input
      ref={inputRef}
      type="search"
      className="cw-input cw-input-with-lead cw-input-with-trail"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
    {value && (
      <span className="cw-input-trail">
        <IconButton size="sm" label="Clear search" onClick={() => onChange("")}>
          <X size={13} />
        </IconButton>
      </span>
    )}
  </div>
);

export interface FilterDropdownProps {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
}

export const FilterDropdown: React.FC<FilterDropdownProps> = ({ label, value, options, onChange }) => (
  <select
    className="cw-select"
    style={{ width: "auto", minWidth: 136 }}
    aria-label={label}
    value={value}
    onChange={(e) => onChange(e.target.value)}
  >
    <option value="">All {label}</option>
    {options.map((opt) => (
      <option key={opt.value} value={opt.value}>
        {opt.label}
      </option>
    ))}
  </select>
);

export const TableToolbar: React.FC<{
  left?: React.ReactNode;
  right?: React.ReactNode;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
}> = ({ left, right, hasActiveFilters, onClearFilters }) => (
  <div className="cw-toolbar">
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--space-2)", flex: 1 }}>
      {left}
      {hasActiveFilters && onClearFilters && (
        <Button size="sm" variant="ghost" onClick={onClearFilters}>
          Clear filters
        </Button>
      )}
    </div>
    {right && (
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--space-2)" }}>
        {right}
      </div>
    )}
  </div>
);

/* ── EmptyState ──────────────────────────────────────────────────────────── */
export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon = <Inbox size={20} />,
  action,
}) => (
  <div className="cw-empty">
    <span style={{ color: "var(--text-muted)", display: "inline-flex" }} aria-hidden="true">
      {icon}
    </span>
    <div style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)" }}>{title}</div>
    {description && <div style={{ maxWidth: 400, fontSize: "var(--text-sm)" }}>{description}</div>}
    {action && <div style={{ marginTop: "var(--space-2)" }}>{action}</div>}
  </div>
);

/* ── DataTable ───────────────────────────────────────────────────────────── */
export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: "left" | "right" | "center";
  width?: string | number;
  render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T> {
  columns: ColumnDef<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  skeletonRows?: number;
  selectedKey?: string | null;
  onRowClick?: (row: T) => void;
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  empty?: React.ReactNode;
  ariaLabel?: string;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  skeletonRows = 5,
  selectedKey,
  onRowClick,
  toolbar,
  footer,
  empty,
  ariaLabel,
}: DataTableProps<T>) {
  return (
    <div className="cw-table-wrap">
      {toolbar}
      <div className="cw-table-scroll">
        <table className="cw-table" aria-label={ariaLabel}>
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} style={{ textAlign: col.align ?? "left", width: col.width }}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: skeletonRows }).map((_, idx) => (
                <tr key={`sk-${idx}`}>
                  {columns.map((col) => (
                    <td key={col.key}>
                      <Skeleton height={14} width="70%" />
                    </td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} style={{ padding: 0 }}>
                  {empty ?? <EmptyState title="No records found" />}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const key = rowKey(row);
                const selected = selectedKey === key;
                return (
                  <tr
                    key={key}
                    className={selected ? "is-selected" : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    style={onRowClick ? { cursor: "pointer" } : undefined}
                  >
                    {columns.map((col) => (
                      <td key={col.key} style={{ textAlign: col.align ?? "left" }}>
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {footer}
    </div>
  );
}

/* ── KpiTrend, MetricCard, ChartContainer, DataSummary ───────────────────── */
export function computeSharePct(part: number, total: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return null;
  return Math.round((part / total) * 1000) / 10;
}

export interface KpiTrendProps {
  pct?: number | null;
  label: string;
  /** When true, positive deltas render as danger and negative deltas as success (e.g., failed emails). */
  invert?: boolean;
  /** When true, renders neutral share percentage without directional arrows (e.g., "84.6% of users"). */
  isShare?: boolean;
  /** Shown when pct is null/undefined (e.g., "New" when previous period was 0 and current > 0). */
  fallbackText?: string;
}

export const KpiTrend: React.FC<KpiTrendProps> = ({
  pct,
  label,
  invert = false,
  isShare = false,
  fallbackText = "—",
}) => {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return (
      <div className="cw-kpi-trend">
        <span className="cw-kpi-trend-val is-flat cw-tabular">{fallbackText}</span>
        <span className="cw-kpi-trend-sub">{label}</span>
      </div>
    );
  }

  if (isShare) {
    return (
      <div className="cw-kpi-trend">
        <span className="cw-kpi-trend-val is-flat cw-tabular">{`${pct.toFixed(1)}%`}</span>
        <span className="cw-kpi-trend-sub">{label}</span>
      </div>
    );
  }

  const isZero = Math.abs(pct) < 0.05;
  const isPositive = pct > 0;
  const toneClass = isZero
    ? "is-flat"
    : (isPositive ? !invert : invert)
      ? "is-up"
      : "is-down";
  const sign = isPositive ? "+" : "";
  const formatted = `${sign}${pct.toFixed(1)}%`;

  return (
    <div className="cw-kpi-trend">
      <span className={`cw-kpi-trend-val ${toneClass} cw-tabular`}>
        {isZero ? (
          <Minus size={13} aria-hidden="true" />
        ) : isPositive ? (
          <TrendingUp size={13} aria-hidden="true" />
        ) : (
          <TrendingDown size={13} aria-hidden="true" />
        )}
        <span>{formatted}</span>
      </span>
      <span className="cw-kpi-trend-sub">{label}</span>
    </div>
  );
};

export interface MetricCardProps {
  label: string;
  value: string | number;
  meta?: string;
  trend?: KpiTrendProps;
  loading?: boolean;
}

export const MetricCard: React.FC<MetricCardProps> = ({ label, value, meta, trend, loading }) => {
  const animatedValue = useCountUp(value);
  return (
    <div className="cw-metric">
      <div className="cw-metric-main">
        <div className="cw-metric-label">{label}</div>
        <div className="cw-metric-value">
          {loading ? <Skeleton height={26} width={72} /> : animatedValue}
        </div>
        {meta && <div className="cw-metric-meta">{meta}</div>}
      </div>
      {!loading && trend && <KpiTrend {...trend} />}
    </div>
  );
};

export const ChartContainer: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, actions, children }) => (
  <section className="cw-card">
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "var(--space-3)", marginBottom: "var(--space-4)" }}>
      <div>
        <h3 style={{ margin: 0, fontSize: "var(--text-md)", color: "var(--text-heading)" }}>{title}</h3>
        {subtitle && <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)", marginTop: 2 }}>{subtitle}</div>}
      </div>
      {actions}
    </div>
    {children}
  </section>
);

export interface DataSummaryItem {
  label: string;
  value: React.ReactNode;
}

export const DataSummary: React.FC<{ items: DataSummaryItem[] }> = ({ items }) => (
  <dl className="cw-summary-list">
    {items.map((item) => (
      <React.Fragment key={item.label}>
        <dt>{item.label}</dt>
        <dd>{item.value}</dd>
      </React.Fragment>
    ))}
  </dl>
);

/* ── FilterChip ──────────────────────────────────────────────────────────── */
export const FilterChip: React.FC<{ label: string; value: string; onRemove: () => void }> = ({
  label,
  value,
  onRemove,
}) => (
  <span className="cw-chip">
    <span>
      {label}: <strong>{value}</strong>
    </span>
    <IconButton size="sm" label={`Remove ${label} filter`} onClick={onRemove} style={{ width: 18, height: 18 }}>
      <X size={11} />
    </IconButton>
  </span>
);

/* ── RelativeTime ────────────────────────────────────────────────────────── */
export function formatRelativeTime(iso: string | Date, nowMs: number = Date.now()): string {
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const diffSec = Math.round((nowMs - date.getTime()) / 1000);
  const abs = Math.abs(diffSec);
  const suffix = diffSec >= 0 ? "ago" : "from now";
  if (abs < 45) return "just now";
  if (abs < 3600) return `${Math.round(abs / 60)}m ${suffix}`;
  if (abs < 86400) return `${Math.round(abs / 3600)}h ${suffix}`;
  if (abs < 86400 * 30) return `${Math.round(abs / 86400)}d ${suffix}`;
  return date.toISOString().slice(0, 10);
}

export const RelativeTime: React.FC<{ value: string | null | undefined }> = ({ value }) => {
  if (!value) return <span>—</span>;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <span>{value}</span>;
  return (
    <time dateTime={date.toISOString()} title={date.toISOString()} className="cw-tabular">
      {formatRelativeTime(date)}
    </time>
  );
};
