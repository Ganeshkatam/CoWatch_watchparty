import React from "react";
import { StatusBadge } from "../data-display/dataDisplay";
import type { AdminPermission } from "../../types";

/* ── HealthIndicator & ServiceStatus ─────────────────────────────────────── */
export type HealthState = "healthy" | "degraded" | "down" | "unknown";

export const HealthIndicator: React.FC<{ state: HealthState; label?: string }> = ({
  state,
  label,
}) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--text-sm)", color: "var(--text-primary)" }}>
    <span className={`cw-health-dot cw-health-${state}`} aria-hidden="true" />
    <span>{label ?? state}</span>
  </span>
);

export interface ServiceStatusProps {
  name: string;
  state: HealthState;
  latencyMs?: number | null;
  detail?: string;
}

export const ServiceStatus: React.FC<ServiceStatusProps> = ({
  name,
  state,
  latencyMs,
  detail,
}) => (
  <div className="cw-card" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
      <span style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{name}</span>
      <HealthIndicator state={state} />
    </div>
    {latencyMs !== undefined && latencyMs !== null && (
      <div className="cw-mono cw-tabular" style={{ color: "var(--text-secondary)" }}>
        {latencyMs} ms
      </div>
    )}
    {detail && <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{detail}</div>}
  </div>
);

/* ── ActivityTimeline ────────────────────────────────────────────────────── */
export interface TimelineEntry {
  id: string;
  title: string;
  timestamp: string;
  state?: HealthState;
  description?: string;
}

export const ActivityTimeline: React.FC<{ entries: TimelineEntry[] }> = ({ entries }) => {
  if (entries.length === 0) {
    return <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>No activity recorded.</div>;
  }
  return (
    <ol className="cw-timeline">
      {entries.map((entry) => (
        <li key={entry.id} className="cw-timeline-item">
          <span className={`cw-health-dot cw-health-${entry.state ?? "unknown"}`} style={{ marginTop: 6 }} aria-hidden="true" />
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-2)" }}>
              <span style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)" }}>{entry.title}</span>
              <span className="cw-mono cw-tabular" style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)" }}>
                {entry.timestamp}
              </span>
            </div>
            {entry.description && (
              <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)", marginTop: 2 }}>
                {entry.description}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
};

/* ── AuditEvent ──────────────────────────────────────────────────────────── */
export interface AuditEventProps {
  action: string;
  actorLabel: string;
  actorRole: string;
  targetType: string;
  targetId?: string | null;
  reason?: string | null;
  timestamp: string;
}

export const AuditEvent: React.FC<AuditEventProps> = ({
  action,
  actorLabel,
  actorRole,
  targetType,
  targetId,
  reason,
  timestamp,
}) => (
  <article style={{ display: "flex", flexDirection: "column", gap: 4 }}>
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--space-2)" }}>
      <span className="cw-mono" style={{ color: "var(--text-heading)", fontWeight: "var(--weight-semibold)" }}>
        {action}
      </span>
      <StatusBadge value={actorRole} />
      <span className="cw-mono cw-tabular" style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)", marginLeft: "auto" }}>
        {timestamp}
      </span>
    </div>
    <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
      <span>{actorLabel}</span>
      <span> · </span>
      <span>{targetType}</span>
      {targetId && <span className="cw-mono"> ({targetId})</span>}
    </div>
    {reason && <div style={{ fontSize: "var(--text-sm)", color: "var(--text-primary)" }}>{reason}</div>}
  </article>
);

/* ── ReportSummary ───────────────────────────────────────────────────────── */
export interface ReportSummaryProps {
  title: string;
  status: string;
  reporter: string;
  target: string;
  reason: string;
  createdAt: string;
}

export const ReportSummary: React.FC<ReportSummaryProps> = ({
  title,
  status,
  reporter,
  target,
  reason,
  createdAt,
}) => (
  <div className="cw-card" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
      <span style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{title}</span>
      <StatusBadge value={status} />
    </div>
    <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
      Reporter: <span style={{ color: "var(--text-primary)" }}>{reporter}</span> · Target:{" "}
      <span className="cw-mono">{target}</span>
    </div>
    <div style={{ fontSize: "var(--text-base)", color: "var(--text-primary)" }}>{reason}</div>
    <div className="cw-mono cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
      {createdAt}
    </div>
  </div>
);

/* ── PermissionGate (Presentation only — backend enforces authority) ─────── */
export interface PermissionGateProps {
  permission: AdminPermission;
  grantedPermissions: readonly AdminPermission[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

export const PermissionGate: React.FC<PermissionGateProps> = ({
  permission,
  grantedPermissions,
  fallback = null,
  children,
}) => {
  if (!grantedPermissions.includes(permission)) return <>{fallback}</>;
  return <>{children}</>;
};

/* ── JsonDiffViewer (Immutable Audit Log Diffs — AUD-003) ───────────────── */
export interface JsonDiffEntry {
  key: string;
  before: string;
  after: string;
  status: "unchanged" | "changed" | "added" | "removed";
}

function serializeDiffValue(val: unknown): string {
  if (val === undefined) return "—";
  if (val === null) return "null";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export function computeJsonDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): JsonDiffEntry[] {
  const b = before ?? {};
  const a = after ?? {};
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)])).sort();
  return keys.map((key) => {
    const hasB = Object.prototype.hasOwnProperty.call(b, key);
    const hasA = Object.prototype.hasOwnProperty.call(a, key);
    const beforeStr = hasB ? serializeDiffValue(b[key]) : "—";
    const afterStr = hasA ? serializeDiffValue(a[key]) : "—";
    const status: JsonDiffEntry["status"] =
      hasB && !hasA
        ? "removed"
        : !hasB && hasA
          ? "added"
          : beforeStr !== afterStr
            ? "changed"
            : "unchanged";
    return { key, before: beforeStr, after: afterStr, status };
  });
}

export const JsonDiffViewer: React.FC<{
  before: Record<string, unknown> | null | undefined;
  after: Record<string, unknown> | null | undefined;
}> = ({ before, after }) => {
  const rows = computeJsonDiff(before, after);
  if (rows.length === 0) {
    return <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>No state snapshot recorded.</div>;
  }
  return (
    <div className="cw-diff" role="table" aria-label="State diff">
      <div className="cw-diff-row cw-diff-head" role="row">
        <span role="columnheader">Field</span>
        <span role="columnheader">Before</span>
        <span role="columnheader">After</span>
      </div>
      {rows.map((row) => (
        <div
          key={row.key}
          role="row"
          className={`cw-diff-row${row.status === "unchanged" ? "" : ` is-${row.status}`}`}
        >
          <span role="cell" style={{ color: "var(--text-heading)", fontWeight: "var(--weight-semibold)" }}>
            {row.key}
          </span>
          <span role="cell" style={{ color: "var(--text-secondary)" }}>
            {row.before}
          </span>
          <span role="cell" style={{ color: "var(--text-primary)" }}>
            {row.after}
          </span>
        </div>
      ))}
    </div>
  );
};
