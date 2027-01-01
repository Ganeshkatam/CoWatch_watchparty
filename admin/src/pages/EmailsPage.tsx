import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  Ban,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Mail,
  RefreshCw,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, Pagination, SegmentedControl, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import {
  ChartContainer,
  computeSharePct,
  DataTable,
  EmptyState,
  FilterDropdown,
  MetricCard,
  SearchInput,
  StatusBadge,
  TableToolbar,
  type ColumnDef,
} from "../components/data-display";
import { ConfirmationDialog, ErrorState, Skeleton, useToast } from "../components/feedback";
import { HealthIndicator, type HealthState } from "../components/operational";
import type { EmailOutboxRow, EmailSummaryData, EmailSuppressionRow, PaginatedResponse } from "../types";

type EmailTab = "overview" | "messages" | "templates" | "suppressions";
type WindowKey = "7" | "30" | "90";

const VALID_EMAIL_TABS = new Set<EmailTab>(["overview", "messages", "templates", "suppressions"]);
const VALID_WINDOWS = new Set<WindowKey>(["7", "30", "90"]);
const VALID_OUTBOX_STATUSES = new Set(["", "PENDING", "RETRY", "PROCESSING", "SENT", "FAILED"]);

const OUTBOX_STATUS_OPTIONS = [
  { value: "PENDING", label: "Pending" },
  { value: "RETRY", label: "Retrying" },
  { value: "PROCESSING", label: "Sending" },
  { value: "SENT", label: "Sent" },
  { value: "FAILED", label: "Failed" },
];

function formatTemplateLabel(raw: string): string {
  return raw
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatStatusLabel(raw: string): string {
  switch (raw.toUpperCase()) {
    case "PENDING":
      return "Pending";
    case "RETRY":
      return "Retrying";
    case "PROCESSING":
      return "Sending";
    case "SENT":
      return "Sent";
    case "FAILED":
      return "Failed";
    default:
      return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function formatShortDay(isoDay: string): string {
  const parts = isoDay.split("-");
  if (parts.length !== 3) return isoDay;
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

function toHealthState(raw: string | undefined): HealthState {
  const v = (raw || "").toLowerCase();
  if (v === "healthy" || v === "ok") return "healthy";
  if (v === "degraded") return "degraded";
  if (v === "unreachable" || v === "down") return "down";
  return "unknown";
}

function humanHealthLabel(raw: string | undefined): string {
  const state = toHealthState(raw);
  if (state === "healthy") return "Operational";
  if (state === "degraded") return "Slow / Degraded";
  if (state === "down") return "Unreachable";
  if (raw === "unconfigured") return "Not Connected";
  return "Unknown";
}

const DeliveryTrendChart: React.FC<{ points: EmailSummaryData["dailyTrend"] }> = ({ points }) => {
  const gradSent = useId().replace(/:/g, "");
  if (points.length === 0) {
    return <EmptyState title="No delivery history" description="Email trends will appear once emails are sent." />;
  }
  const maxVal = Math.max(1, ...points.map((p) => Math.max(p.sent, p.delivered, p.failed)));
  const w = 560;
  const h = 175;
  const padL = 32;
  const padR = 10;
  const padT = 14;
  const padB = 10;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const baseY = padT + plotH;

  const toCoords = (vals: number[]) =>
    vals.map((v, idx) => ({
      x: vals.length === 1 ? padL + plotW / 2 : padL + (idx / (vals.length - 1)) * plotW,
      y: baseY - (v / maxVal) * plotH,
    }));

  const buildPath = (coords: Array<{ x: number; y: number }>) => {
    if (coords.length === 0) return "";
    let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const mx = (coords[i].x + coords[i + 1].x) / 2;
      d += ` C ${mx.toFixed(2)} ${coords[i].y.toFixed(2)}, ${mx.toFixed(2)} ${coords[i + 1].y.toFixed(2)}, ${coords[i + 1].x.toFixed(2)} ${coords[i + 1].y.toFixed(2)}`;
    }
    return d;
  };

  const sentCoords = toCoords(points.map((p) => p.sent));
  const delCoords = toCoords(points.map((p) => p.delivered));
  const sentPath = buildPath(sentCoords);
  const delPath = buildPath(delCoords);
  const sentArea = `${sentPath} L ${sentCoords[sentCoords.length - 1].x.toFixed(2)} ${baseY} L ${sentCoords[0].x.toFixed(2)} ${baseY} Z`;
  const totalSent = points.reduce((s, p) => s + p.sent, 0);
  const totalDel = points.reduce((s, p) => s + p.delivered, 0);

  return (
    <div className="cw-analytics-chart-wrap">
      <div style={{ display: "flex", gap: 14, justifyContent: "flex-end", fontSize: "var(--text-xs)", color: "var(--text-secondary)", marginBottom: 4 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "var(--radius-pill)", background: "var(--brand-primary)" }} />
          Sent ({totalSent})
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "var(--radius-pill)", background: "var(--viz-amber)" }} />
          Delivered ({totalDel})
        </span>
      </div>
      <svg className="cw-analytics-svg" viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <linearGradient id={gradSent} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand-primary)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--brand-primary)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, Math.round(maxVal / 2), maxVal].filter((v, i, a) => a.indexOf(v) === i).map((val) => {
          const y = baseY - (val / maxVal) * plotH;
          return (
            <g key={val}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="var(--divider)" strokeDasharray={val === 0 ? undefined : "3 4"} />
              <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                {val}
              </text>
            </g>
          );
        })}
        <path d={sentArea} fill={`url(#${gradSent})`} />
        <path d={sentPath} fill="none" stroke="var(--brand-primary)" strokeWidth="2.4" strokeLinecap="round" />
        <path d={delPath} fill="none" stroke="var(--viz-amber)" strokeWidth="2" strokeLinecap="round" strokeDasharray="4 3" />
      </svg>
      <div className="cw-analytics-axis">
        <span>{formatShortDay(points[0].day)}</span>
        <span className="cw-tabular">{totalSent === 0 ? "No emails in window" : `${totalSent} sent`}</span>
        <span>{formatShortDay(points[points.length - 1].day)}</span>
      </div>
    </div>
  );
};

const CategoryDonut: React.FC<{ rows: EmailSummaryData["byCategory"] }> = ({ rows }) => {
  const total = rows.reduce((s, r) => s + r.count, 0);
  if (rows.length === 0 || total === 0) {
    return <EmptyState title="No emails yet" description="Categories will appear as messages are queued." />;
  }
  const palette = ["var(--brand-primary)", "var(--viz-amber)", "var(--viz-teal)", "var(--viz-pink)"];
  const r = 46;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="cw-analytics-donut-wrap">
      <svg width="124" height="124" viewBox="0 0 124 124" role="img" aria-label={`Email categories: ${total} total`}>
        <circle cx="62" cy="62" r={r} fill="none" stroke="var(--bg-elevated)" strokeWidth="14" />
        {rows.map((item, idx) => {
          const frac = item.count / total;
          const dash = frac * circumference;
          const seg = (
            <circle
              key={item.category}
              cx="62"
              cy="62"
              r={r}
              fill="none"
              stroke={palette[idx % palette.length]}
              strokeWidth="14"
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 62 62)"
            />
          );
          offset += dash;
          return seg;
        })}
        <text x="62" y="58" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--text-heading)">
          {total}
        </text>
        <text x="62" y="74" textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">
          EMAILS
        </text>
      </svg>

      <div style={{ flex: 1, minWidth: 140, display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
        {rows.map((item, idx) => {
          const pct = computeSharePct(item.count, total) ?? 0;
          return (
            <div key={item.category} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-sm)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--text-primary)" }}>
                <span style={{ width: 9, height: 9, borderRadius: "var(--radius-pill)", background: palette[idx % palette.length] }} />
                {item.category}
              </span>
              <span className="cw-tabular" style={{ color: "var(--text-heading)", fontWeight: "var(--weight-semibold)" }}>
                {pct.toFixed(1)}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const EmailsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("emails:write");
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") || "overview";
  const tab: EmailTab = VALID_EMAIL_TABS.has(rawTab as EmailTab) ? (rawTab as EmailTab) : "overview";
  const rawDays = searchParams.get("days") || "30";
  const days: WindowKey = VALID_WINDOWS.has(rawDays as WindowKey) ? (rawDays as WindowKey) : "30";
  const rawStatus = (searchParams.get("status") || "").toUpperCase();
  const statusFilter = VALID_OUTBOX_STATUSES.has(rawStatus) ? rawStatus : "";
  const templateFilter = searchParams.get("template") || "";
  const searchQuery = searchParams.get("q") || "";
  const selectedId = searchParams.get("msg") || "";
  const rawPage = Number(searchParams.get("page"));
  const activePage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const updateParams = useCallback(
    (patch: Record<string, string | null>, replace = true) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v) next.delete(k);
        else next.set(k, v);
      }
      setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams],
  );

  const [summary, setSummary] = useState<EmailSummaryData | null>(null);
  const [outbox, setOutbox] = useState<EmailOutboxRow[]>([]);
  const [outboxPage, setOutboxPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [suppressions, setSuppressions] = useState<EmailSuppressionRow[]>([]);
  const [suppPage, setSuppPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [selectedDetail, setSelectedDetail] = useState<EmailOutboxRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingDeleteHash, setPendingDeleteHash] = useState<string | null>(null);
  const [retryingBulk, setRetryingBulk] = useState(false);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: tab });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sum = await adminFetch<EmailSummaryData>(`/api/admin/emails/summary?days=${days}`);
      setSummary(sum);
      if (tab === "overview" || tab === "messages") {
        const params = new URLSearchParams({ page: String(activePage), limit: tab === "overview" ? "10" : "20" });
        if (statusFilter) params.set("status", statusFilter);
        if (templateFilter) params.set("template", templateFilter);
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        const res = await adminFetch<PaginatedResponse<EmailOutboxRow>>(`/api/admin/emails/outbox?${params}`);
        setOutbox(res.items);
        setOutboxPage(res.pagination);
        setSelectedIds([]);
      } else if (tab === "suppressions") {
        const res = await adminFetch<PaginatedResponse<EmailSuppressionRow>>(`/api/admin/emails/suppressions?page=${activePage}&limit=20`);
        setSuppressions(res.items);
        setSuppPage(res.pagination);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load email operations");
    } finally {
      setLoading(false);
    }
  }, [tab, days, statusFilter, templateFilter, searchQuery, activePage]);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["emails"], () => {
    void load();
  });

  useEffect(() => {
    if (!selectedId) {
      setSelectedDetail(null);
      return;
    }
    const local = outbox.find((j) => j.id === selectedId);
    if (local) setSelectedDetail(local);
    let cancelled = false;
    void adminFetch<{ message: EmailOutboxRow }>(`/api/admin/emails/outbox/${encodeURIComponent(selectedId)}`)
      .then((res) => {
        if (!cancelled) setSelectedDetail(res.message);
      })
      .catch(() => {
        // Keep local fallback if already loaded
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, outbox]);

  const retryJob = useCallback(async (id: string) => {
    try {
      await adminFetch(`/api/admin/emails/outbox/${id}/retry`, { method: "POST" });
      push("Email queued to send again.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Could not retry email", "danger");
    }
  }, [load, push]);

  const bulkRetry = async () => {
    if (selectedIds.length === 0) return;
    setRetryingBulk(true);
    try {
      const res = await adminFetch<{ retriedCount: number }>("/api/admin/emails/outbox/bulk-retry", {
        method: "POST",
        body: { ids: selectedIds },
      });
      push(`Re-queued ${res.retriedCount} failed email${res.retriedCount === 1 ? "" : "s"}.`, "success");
      setSelectedIds([]);
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Could not retry selected emails", "danger");
    } finally {
      setRetryingBulk(false);
    }
  };

  const removeSuppression = async (hash: string) => {
    try {
      await adminFetch(`/api/admin/emails/suppressions/${hash}`, { method: "DELETE" });
      push("Address removed from blocked list.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Could not remove blocked address", "danger");
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const m = summary?.metrics;
  const totalCount = m?.total ?? 0;

  const templateOptions = useMemo(
    () => (summary?.templates ?? []).map((t) => ({ value: t.templateKey, label: formatTemplateLabel(t.templateKey) })),
    [summary?.templates],
  );

  const outboxColumns = useMemo<ColumnDef<EmailOutboxRow>[]>(() => {
    const cols: ColumnDef<EmailOutboxRow>[] = [];
    if (canWrite) {
      cols.push({
        key: "pick",
        header: "",
        width: 34,
        render: (j) => (
          <input
            type="checkbox"
            aria-label={`Select email ${j.id.slice(0, 8)}`}
            checked={selectedIds.includes(j.id)}
            disabled={j.status.toUpperCase() !== "FAILED"}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggleSelect(j.id)}
          />
        ),
      });
    }
    cols.push(
      {
        key: "recipient",
        header: "Recipient",
        render: (j) => (
          <div>
            <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
              {j.recipient_hint || "Member"}
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
              #{j.id.slice(0, 8).toUpperCase()}
            </div>
          </div>
        ),
      },
      {
        key: "category",
        header: "Category",
        render: (j) => <StatusBadge tone="brand" value={j.category || "System & Updates"} />,
      },
      {
        key: "template",
        header: "Template",
        render: (j) => <span style={{ color: "var(--text-primary)" }}>{formatTemplateLabel(j.template_key)}</span>,
      },
      {
        key: "status",
        header: "Status",
        render: (j) => <StatusBadge value={j.status} label={formatStatusLabel(j.status)} />,
      },
      {
        key: "created",
        header: "Sent At",
        render: (j) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(j.sent_at || j.created_at)}</span>,
      },
    );
    return cols;
  }, [canWrite, selectedIds]);

  const suppressionColumns = useMemo<ColumnDef<EmailSuppressionRow>[]>(() => {
    const cols: ColumnDef<EmailSuppressionRow>[] = [
      { key: "hash", header: "Protected Reference", render: (s) => <span className="cw-mono">{s.email_hash.slice(0, 12)}…</span> },
      { key: "reason", header: "Reason", render: (s) => <StatusBadge value={s.reason} /> },
      { key: "source", header: "Source", render: (s) => s.source || "Automatic" },
      {
        key: "created",
        header: "Blocked On",
        render: (s) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(s.created_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (s) => (
          <Button size="sm" variant="danger-subtle" onClick={() => setPendingDeleteHash(s.email_hash)}>
            Remove
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite]);

  const renderMessageTableWithDetail = () => (
    <div className="cw-ops-split">
      <DataTable
        ariaLabel="Email delivery messages"
        columns={outboxColumns}
        rows={outbox}
        rowKey={(j) => j.id}
        loading={loading}
        selectedKey={selectedId || null}
        onRowClick={(row) => updateParams({ msg: row.id }, false)}
        toolbar={
          <TableToolbar
            left={
              <>
                <SearchInput
                  value={searchQuery}
                  onChange={(next) => updateParams({ q: next || null, page: "1" }, true)}
                  placeholder="Search by ID, template, or issue..."
                  ariaLabel="Search emails"
                />
                <FilterDropdown
                  label="Status"
                  value={statusFilter}
                  options={OUTBOX_STATUS_OPTIONS}
                  onChange={(next) => updateParams({ status: next || null, page: "1" }, true)}
                />
                {templateOptions.length > 0 && (
                  <FilterDropdown
                    label="Templates"
                    value={templateFilter}
                    options={templateOptions}
                    onChange={(next) => updateParams({ template: next || null, page: "1" }, true)}
                  />
                )}
              </>
            }
            hasActiveFilters={Boolean(statusFilter || templateFilter || searchQuery)}
            onClearFilters={() => updateParams({ status: null, template: null, q: null, page: "1" }, true)}
          />
        }
        empty={
          <EmptyState
            icon={<Mail size={20} />}
            title="No messages yet"
            description={statusFilter || templateFilter || searchQuery ? "Try clearing your filters to see more emails." : "Emails sent by CoWatch will appear here."}
          />
        }
        footer={
          <>
            {canWrite && selectedIds.length > 0 && (
              <div className="cw-bulk-bar">
                <span style={{ fontSize: "var(--text-sm)", color: "var(--text-heading)", fontWeight: "var(--weight-medium)" }}>
                  {selectedIds.length} failed selected
                </span>
                <Button size="sm" variant="primary" leftIcon={<RotateCcw size={13} />} loading={retryingBulk} onClick={() => void bulkRetry()}>
                  Retry Selected
                </Button>
              </div>
            )}
            <Pagination
              page={outboxPage.page}
              pageSize={outboxPage.limit}
              total={outboxPage.total}
              onPageChange={(next) => updateParams({ page: String(next) }, true)}
            />
          </>
        }
      />

      <aside className="cw-detail-panel" aria-label="Selected email details">
        {!selectedDetail ? (
          <EmptyState
            icon={<Mail size={20} />}
            title="Select a message"
            description="Choose an email from the list to review its details and delivery timeline."
          />
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
              <div>
                <div style={{ fontWeight: "var(--weight-bold)", fontSize: "var(--text-lg)", color: "var(--text-heading)" }}>
                  #{selectedDetail.id.slice(0, 8).toUpperCase()}
                </div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                  {formatTemplateLabel(selectedDetail.template_key)}
                </div>
              </div>
              <StatusBadge value={selectedDetail.status} label={formatStatusLabel(selectedDetail.status)} />
            </div>

            <div className="cw-kv-list">
              <div className="cw-kv-row">
                <span className="cw-kv-key">Recipient</span>
                <span className="cw-kv-val">{selectedDetail.recipient_hint || "Member"}</span>
              </div>
              <div className="cw-kv-row">
                <span className="cw-kv-key">Category</span>
                <span className="cw-kv-val">{selectedDetail.category || "System & Updates"}</span>
              </div>
              <div className="cw-kv-row">
                <span className="cw-kv-key">Attempts</span>
                <span className="cw-kv-val cw-tabular">{selectedDetail.attempt_count}</span>
              </div>
              {selectedDetail.last_error_code && (
                <div className="cw-kv-row">
                  <span className="cw-kv-key">Issue</span>
                  <span className="cw-kv-val" style={{ color: "var(--status-danger-fg)" }}>
                    {selectedDetail.last_error_code.replace(/_/g, " ")}
                  </span>
                </div>
              )}
            </div>

            <div style={{ borderTop: "1px solid var(--divider)", paddingTop: "var(--space-3)" }}>
              <div style={{ fontWeight: "var(--weight-semibold)", fontSize: "var(--text-sm)", color: "var(--text-heading)", marginBottom: 10 }}>
                Delivery Timeline
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: "var(--text-xs)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-primary)" }}>
                    <Clock size={13} color="var(--brand-primary)" /> Queued
                  </span>
                  <span style={{ color: "var(--text-muted)" }}>{formatDate(selectedDetail.created_at)}</span>
                </div>
                {selectedDetail.last_attempt_at && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-primary)" }}>
                      <Activity size={13} color="var(--viz-amber)" /> Last Attempt
                    </span>
                    <span style={{ color: "var(--text-muted)" }}>{formatDate(selectedDetail.last_attempt_at)}</span>
                  </div>
                )}
                {selectedDetail.sent_at && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-primary)" }}>
                      <CheckCircle2 size={13} color="var(--status-success-fg)" /> Sent
                    </span>
                    <span style={{ color: "var(--text-muted)" }}>{formatDate(selectedDetail.sent_at)}</span>
                  </div>
                )}
                {selectedDetail.delivered_at && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-primary)" }}>
                      <CheckCircle2 size={13} color="var(--status-success-fg)" /> Delivered
                    </span>
                    <span style={{ color: "var(--text-muted)" }}>{formatDate(selectedDetail.delivered_at)}</span>
                  </div>
                )}
                {selectedDetail.bounced_at && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--status-danger-fg)" }}>
                      <XCircle size={13} /> Bounced
                    </span>
                    <span style={{ color: "var(--text-muted)" }}>{formatDate(selectedDetail.bounced_at)}</span>
                  </div>
                )}
              </div>
            </div>

            {canWrite && selectedDetail.status.toUpperCase() === "FAILED" && (
              <Button variant="primary" leftIcon={<RotateCcw size={14} />} onClick={() => void retryJob(selectedDetail.id)}>
                Retry Delivery
              </Button>
            )}
          </>
        )}
      </aside>
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Email Operations"
        subtitle="Track transactional messages, templates, delivery health, and blocked addresses."
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Emails" }]} />}
        actions={
          <>
            <SegmentedControl<WindowKey>
              ariaLabel="Time range"
              value={days}
              onChange={(v) => updateParams({ days: v === "30" ? null : v }, true)}
              options={[
                { value: "7", label: "7d" },
                { value: "30", label: "30d" },
                { value: "90", label: "90d" },
              ]}
            />
            <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <Tabs<EmailTab>
          ariaLabel="Email sections"
          value={tab}
          onChange={(next) => updateParams({ tab: next === "overview" ? null : next, page: "1", msg: null }, false)}
          options={[
            { value: "overview", label: "Overview", icon: <Layers size={14} /> },
            { value: "messages", label: "Messages", icon: <Mail size={14} />, count: totalCount },
            { value: "templates", label: "Templates", icon: <FileText size={14} />, count: summary?.notificationTypes.length ?? 0 },
            { value: "suppressions", label: "Blocked", icon: <Ban size={14} />, count: summary?.suppressionsCount ?? 0 },
          ]}
        />

        <div className="cw-kpi-strip-6">
          <MetricCard label="Total Messages" value={totalCount} loading={loading && !summary} meta={`${m?.sent_today ?? 0} sent today`} />
          <MetricCard
            label="Delivered"
            value={m?.delivered ?? 0}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct(m?.delivered ?? 0, totalCount), label: "delivery share", isShare: true } : undefined}
          />
          <MetricCard
            label="Sent"
            value={m?.sent ?? 0}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct(m?.sent ?? 0, totalCount), label: "of total", isShare: true } : undefined}
          />
          <MetricCard
            label="Pending / Retry"
            value={(m?.pending ?? 0) + (m?.processing ?? 0)}
            loading={loading && !summary}
            meta="In queue"
          />
          <MetricCard
            label="Failed / Bounced"
            value={(m?.failed ?? 0) + (m?.bounced ?? 0)}
            loading={loading && !summary}
            trend={summary ? { pct: computeSharePct((m?.failed ?? 0) + (m?.bounced ?? 0), totalCount), label: "of total", isShare: true } : undefined}
          />
          <MetricCard
            label="Complaints"
            value={m?.complaints ?? 0}
            loading={loading && !summary}
            meta={`${summary?.suppressionsCount ?? 0} blocked`}
          />
        </div>

        {tab === "overview" && (
          <>
            <div className="cw-grid-1-5-1">
              <ChartContainer title="Delivery Trend" subtitle={`Sent vs. delivered over the last ${days} days`}>
                {loading && !summary ? <Skeleton height={185} /> : <DeliveryTrendChart points={summary?.dailyTrend ?? []} />}
              </ChartContainer>

              <ChartContainer title="Email Categories" subtitle="Share of messages by purpose">
                {loading && !summary ? <Skeleton height={150} /> : <CategoryDonut rows={summary?.byCategory ?? []} />}
              </ChartContainer>

              <ChartContainer title="Service Health" subtitle="Live delivery service check">
                <div className="cw-kv-list">
                  <div className="cw-kv-row">
                    <span className="cw-kv-key">Email Service</span>
                    <HealthIndicator
                      state={toHealthState(summary?.serviceHealth.status)}
                      label={humanHealthLabel(summary?.serviceHealth.status)}
                    />
                  </div>
                  <div className="cw-kv-row">
                    <span className="cw-kv-key">Response Time</span>
                    <span className="cw-kv-val cw-tabular">
                      {summary?.serviceHealth.latencyMs !== null && summary?.serviceHealth.latencyMs !== undefined
                        ? `${summary.serviceHealth.latencyMs} ms`
                        : "—"}
                    </span>
                  </div>
                  <div className="cw-kv-row">
                    <span className="cw-kv-key">Last Checked</span>
                    <span className="cw-kv-val">
                      {summary?.serviceHealth.checkedAt ? formatDate(summary.serviceHealth.checkedAt) : "—"}
                    </span>
                  </div>
                  <div className="cw-kv-row">
                    <span className="cw-kv-key">Sent Today</span>
                    <span className="cw-kv-val cw-tabular">{m?.sent_today ?? 0}</span>
                  </div>
                  <div className="cw-kv-row">
                    <span className="cw-kv-key">Blocked List</span>
                    <span className="cw-kv-val cw-tabular">{summary?.suppressionsCount ?? 0}</span>
                  </div>
                </div>
              </ChartContainer>
            </div>

            {renderMessageTableWithDetail()}
          </>
        )}

        {tab === "messages" && renderMessageTableWithDetail()}

        {tab === "templates" && (
          <div className="cw-grid-2-1">
            <DataTable
              ariaLabel="Notification and email templates"
              loading={loading}
              rows={summary?.notificationTypes ?? []}
              rowKey={(t) => t.type}
              columns={[
                {
                  key: "type",
                  header: "Message Type",
                  render: (t) => (
                    <div>
                      <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
                        {formatTemplateLabel(t.type)}
                      </div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                        {t.description || "Platform notification"}
                      </div>
                    </div>
                  ),
                },
                {
                  key: "category",
                  header: "Category",
                  render: (t) => <StatusBadge tone="brand" value={t.category ? formatTemplateLabel(t.category) : "General"} />,
                },
                {
                  key: "channels",
                  header: "Channels",
                  render: (t) => (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {t.email_eligible && <StatusBadge tone="success" value="Email" />}
                      {t.in_app_eligible && <StatusBadge tone="info" value="In-app" />}
                    </div>
                  ),
                },
              ]}
              empty={<EmptyState title="No templates found" description="Email templates will appear here once configured." />}
            />

            <ChartContainer title="Template Activity" subtitle="Messages queued per template">
              {(summary?.templates.length ?? 0) === 0 ? (
                <EmptyState title="No activity yet" description="Template counts appear after emails are sent." />
              ) : (
                <div className="cw-service-list">
                  {(summary?.templates ?? []).map((t) => (
                    <div key={t.templateKey} className="cw-service-row">
                      <div>
                        <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
                          {formatTemplateLabel(t.templateKey)}
                        </div>
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{t.category}</div>
                      </div>
                      <div className="cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-primary)" }}>
                        <strong>{t.count}</strong> total · {t.failedCount} failed
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </ChartContainer>
          </div>
        )}

        {tab === "suppressions" && (
          <DataTable
            ariaLabel="Blocked email addresses"
            columns={suppressionColumns}
            rows={suppressions}
            rowKey={(s) => s.email_hash}
            loading={loading}
            empty={<EmptyState title="No blocked addresses" description="Addresses that bounce or report spam will appear here." />}
            footer={
              <Pagination
                page={suppPage.page}
                pageSize={suppPage.limit}
                total={suppPage.total}
                onPageChange={(next) => updateParams({ page: String(next) }, true)}
              />
            }
          />
        )}
      </div>

      <ConfirmationDialog
        open={Boolean(pendingDeleteHash)}
        tier="reversible"
        destructive
        title="Remove Blocked Address"
        description="Allow future emails to be sent to this address again?"
        confirmLabel="Remove"
        onCancel={() => setPendingDeleteHash(null)}
        onConfirm={() => {
          if (!pendingDeleteHash) return;
          const hash = pendingDeleteHash;
          setPendingDeleteHash(null);
          void removeSuppression(hash);
        }}
      />
    </div>
  );
};
