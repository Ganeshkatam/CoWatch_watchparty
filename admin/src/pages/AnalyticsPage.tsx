import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Download,
  Flag,
  Layers,
  MessageSquare,
  Monitor,
  RefreshCw,
  Shield,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import {
  Avatar,
  ChartContainer,
  computeSharePct,
  EmptyState,
  MetricCard,
  StatusBadge,
} from "../components/data-display";
import { ErrorState, Skeleton, useToast } from "../components/feedback";

interface DailyPoint {
  day: string;
  count: number;
}

interface TopHostRow {
  ownerId: string;
  label: string;
  roomCount: number;
  activeCount: number;
}

interface RecentActivityRow {
  id: string;
  kind: string;
  title: string;
  created_at: string;
}

interface AnalyticsPayload {
  generatedAt: string;
  windowDays: number;
  summary?: {
    totalUsers: number;
    verifiedUsers: number;
    verificationRate: number | null;
    totalRooms: number;
    activeRooms: number;
    permanentRooms: number;
    totalMessages: number;
    totalBans: number;
    openReports?: number;
    totalReports?: number;
    activeUsersWindow?: number;
    activeUsers24h?: number;
    liveSessions?: number;
  };
  series: {
    signups: DailyPoint[];
    roomsCreated: DailyPoint[];
    messagesSent?: DailyPoint[];
  };
  trends?: {
    signups: { current: number; previous: number; changePct: number | null };
    roomsCreated: { current: number; previous: number; changePct: number | null };
    messagesSent?: { current: number; previous: number; changePct: number | null };
    reports?: { current: number; previous: number; changePct: number | null };
    emailDeliveryRate: { current: number | null; previous: number | null; changePts: number | null };
    feedbackAvgRating: { current: number | null; previous: number | null; changePct: number | null };
  };
  breakdowns: {
    roomsByStatus: Array<{ status: string; count: number }>;
    roomsByPolicy: Array<{ policy: string; count: number }>;
    reportsByStatus: Array<{ status: string; count: number }>;
    reportsByCategory?: Array<{ category: string; count: number }>;
    emailsByStatus: Array<{ status: string; count: number }>;
    plans: Array<{ plan_id: string; count: number }>;
    topHosts?: TopHostRow[];
  };
  recentActivity?: RecentActivityRow[];
  feedback: {
    total: number;
    avgRating: number | null;
    newCount: number;
    actionedCount: number;
  };
  emailDeliveryRate: number | null;
}

type WindowKey = "7" | "30" | "90" | "365";
type ChartMode = "area" | "bar";
type AnalyticsTab = "overview" | "users" | "rooms" | "engagement" | "safety" | "system";

const VALID_WINDOWS = new Set<WindowKey>(["7", "30", "90", "365"]);
const VALID_CHARTS = new Set<ChartMode>(["area", "bar"]);
const VALID_TABS = new Set<AnalyticsTab>(["overview", "users", "rooms", "engagement", "safety", "system"]);

function formatShortDate(isoDay: string): string {
  const parts = isoDay.split("-");
  if (parts.length !== 3) return isoDay;
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

function formatCategoryLabel(raw: string): string {
  switch (raw) {
    case "inappropriate_content":
      return "Inappropriate Content";
    case "hate_speech":
      return "Hate Speech";
    case "harassment":
      return "Harassment";
    case "spam":
      return "Spam";
    case "copyright":
      return "Copyright";
    case "other":
      return "Other";
    default:
      return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function formatPolicyLabel(raw: string): string {
  switch (raw) {
    case "open":
    case "public":
      return "Open Rooms";
    case "passcode":
    case "protected":
      return "Passcode Protected";
    case "invite":
    case "invite_only":
      return "Invite Only";
    case "private":
      return "Private";
    default:
      return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

function formatActivityTitle(item: RecentActivityRow): string {
  if (item.kind === "user") return `New member joined · ${item.title}`;
  if (item.kind === "room") return `Room created · ${item.title}`;
  const humanAction = item.title
    .replace(/\./g, " ")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return humanAction;
}

function buildSmoothPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX.toFixed(2)} ${p0.y.toFixed(2)}, ${midX.toFixed(2)} ${p1.y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }
  return d;
}

function toCumulative(points: DailyPoint[]): DailyPoint[] {
  let running = 0;
  return points.map((pt) => {
    running += pt.count;
    return { day: pt.day, count: running };
  });
}

function bucketPoints(points: DailyPoint[], targetBuckets = 5): Array<{ label: string; count: number }> {
  if (points.length === 0) return [];
  const count = Math.min(targetBuckets, points.length);
  const size = Math.ceil(points.length / count);
  const out: Array<{ label: string; count: number }> = [];
  for (let i = 0; i < points.length; i += size) {
    const slice = points.slice(i, i + size);
    const start = formatShortDate(slice[0].day);
    const end = formatShortDate(slice[slice.length - 1].day);
    out.push({
      label: slice.length === 1 ? start : `${start} – ${end}`,
      count: slice.reduce((s, p) => s + p.count, 0),
    });
  }
  return out;
}

function csvCell(value: string | number): string {
  const raw = String(value);
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

const InteractiveSeriesChart: React.FC<{
  points: DailyPoint[];
  colorVar: string;
  label: string;
  mode: ChartMode;
  cumulative?: boolean;
}> = ({ points, colorVar, label, mode, cumulative = false }) => {
  const gradId = useId().replace(/:/g, "");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(() => (cumulative ? toCumulative(points) : points), [points, cumulative]);
  const cumulativeTotals = useMemo(() => toCumulative(points), [points]);
  const rawTotal = useMemo(() => points.reduce((s, p) => s + p.count, 0), [points]);

  if (series.length === 0) {
    return <EmptyState title={`No ${label} data`} description="Activity will appear once recorded." />;
  }

  const maxVal = Math.max(1, ...series.map((p) => p.count));
  const vbW = 600;
  const vbH = 190;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 10;
  const plotW = vbW - padL - padR;
  const plotH = vbH - padT - padB;
  const baseY = padT + plotH;

  const coords = series.map((pt, idx) => {
    const x = series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
    const y = baseY - (pt.count / maxVal) * plotH;
    return { x, y, pt };
  });

  const linePath = buildSmoothPath(coords);
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(2)} ${baseY.toFixed(2)} L ${coords[0].x.toFixed(2)} ${baseY.toFixed(2)} Z`
      : "";

  const ticks = [0, Math.round(maxVal / 2), maxVal].filter((v, i, arr) => arr.indexOf(v) === i);
  const activeCoord = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;
  const activeLeftPct = activeCoord ? Math.min(84, Math.max(16, (activeCoord.x / vbW) * 100)) : 50;

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * vbW;
    const clamped = Math.max(padL, Math.min(vbW - padR, relX));
    const idx = series.length <= 1 ? 0 : Math.round(((clamped - padL) / plotW) * (series.length - 1));
    setHoverIdx(Math.min(series.length - 1, Math.max(0, idx)));
  };

  return (
    <div className="cw-analytics-chart-wrap" role="img" aria-label={`${label}: ${rawTotal} total across ${points.length} days`}>
      {activeCoord && hoverIdx !== null && (
        <div className="cw-analytics-tooltip" style={{ left: `${activeLeftPct}%` }}>
          <div className="cw-analytics-tooltip-date">{formatShortDate(activeCoord.pt.day)}</div>
          <div className="cw-analytics-tooltip-val cw-tabular">
            {activeCoord.pt.count.toLocaleString()} {cumulative ? "cumulative" : label}
          </div>
          {!cumulative && (
            <div className="cw-analytics-tooltip-sub cw-tabular">
              Running total: {(cumulativeTotals[hoverIdx]?.count ?? 0).toLocaleString()}
            </div>
          )}
        </div>
      )}

      <svg
        className="cw-analytics-svg"
        viewBox={`0 0 ${vbW} ${vbH}`}
        onMouseMove={handlePointerMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colorVar} stopOpacity="0.28" />
            <stop offset="100%" stopColor={colorVar} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {ticks.map((val) => {
          const y = baseY - (val / maxVal) * plotH;
          return (
            <g key={val}>
              <line
                x1={padL}
                y1={y}
                x2={vbW - padR}
                y2={y}
                stroke="var(--divider)"
                strokeWidth="1"
                strokeDasharray={val === 0 ? undefined : "3 4"}
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                {val}
              </text>
            </g>
          );
        })}

        {mode === "bar" && !cumulative ? (
          coords.map(({ x, pt }, idx) => {
            const barW = Math.max(2, Math.min(18, plotW / Math.max(1, series.length) - 2));
            const h = pt.count > 0 ? Math.max(4, (pt.count / maxVal) * plotH) : 2;
            const isHovered = hoverIdx === idx;
            return (
              <rect
                key={pt.day}
                x={x - barW / 2}
                y={baseY - h}
                width={barW}
                height={h}
                rx={3}
                fill={pt.count > 0 ? colorVar : "var(--bg-elevated)"}
                opacity={hoverIdx === null || isHovered ? 1 : 0.45}
              />
            );
          })
        ) : (
          <>
            <path d={areaPath} fill={`url(#${gradId})`} />
            <path d={linePath} fill="none" stroke={colorVar} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            {coords.length <= 31 &&
              coords.map(({ x, y, pt }, idx) =>
                pt.count > 0 || hoverIdx === idx ? (
                  <circle
                    key={pt.day}
                    cx={x}
                    cy={y}
                    r={hoverIdx === idx ? 5 : 2.8}
                    fill="var(--bg-card)"
                    stroke={colorVar}
                    strokeWidth="2"
                  />
                ) : null,
              )}
          </>
        )}

        {activeCoord && (
          <line
            x1={activeCoord.x}
            y1={padT}
            x2={activeCoord.x}
            y2={baseY}
            stroke="var(--border-hover)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}
      </svg>

      <div className="cw-analytics-axis">
        <span>{formatShortDate(points[0].day)}</span>
        <span className="cw-tabular">
          {rawTotal === 0 ? `0 ${label} in window` : `${rawTotal.toLocaleString()} total`}
        </span>
        <span>{formatShortDate(points[points.length - 1].day)}</span>
      </div>
    </div>
  );
};

const BucketedBarChart: React.FC<{ buckets: Array<{ label: string; count: number }>; unit: string }> = ({ buckets, unit }) => {
  const maxVal = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((s, b) => s + b.count, 0);
  if (buckets.length === 0 || total === 0) {
    return <EmptyState title={`No ${unit} in this period`} description="Try switching to a wider date range." />;
  }
  const minInnerWidth = buckets.length > 7 ? buckets.length * 44 : 0;
  return (
    <div
      tabIndex={minInnerWidth > 0 ? 0 : undefined}
      role={minInnerWidth > 0 ? "region" : undefined}
      aria-label={minInnerWidth > 0 ? `${unit} bar chart` : undefined}
      style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", minWidth: minInnerWidth > 0 ? `${minInnerWidth}px` : undefined }}>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`, gap: 10, alignItems: "end", height: 140, paddingTop: 12 }}>
          {buckets.map((b, idx) => {
            const pct = b.count > 0 ? Math.max(10, Math.round((b.count / maxVal) * 100)) : 4;
            const isLast = idx === buckets.length - 1;
            return (
              <div key={b.label} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, height: "100%", justifyContent: "flex-end" }}>
                <span className="cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", fontWeight: "var(--weight-semibold)" }}>
                  {b.count}
                </span>
                <div
                  style={{
                    width: "100%",
                    maxWidth: 48,
                    height: `${pct}%`,
                    borderRadius: "var(--radius-sm) var(--radius-sm) 2px 2px",
                    background: b.count === 0 ? "var(--bg-elevated)" : isLast ? "var(--brand-primary)" : "var(--brand-primary-soft)",
                    border: b.count > 0 && !isLast ? "1px solid var(--brand-primary)" : "none",
                  }}
                />
              </div>
            );
          })}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`, gap: 8 }}>
          {buckets.map((b) => (
            <span key={b.label} style={{ fontSize: "10px", color: "var(--text-muted)", textAlign: "center", lineHeight: 1.2 }}>
              {b.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

const BreakdownBars: React.FC<{
  rows: Array<{ label: string; count: number; colorVar?: string }>;
  emptyTitle: string;
}> = ({ rows, emptyTitle }) => {
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  if (rows.length === 0 || total === 0) {
    return <EmptyState title={emptyTitle} description="No records in this category yet." />;
  }
  return (
    <div className="cw-analytics-bars">
      {rows.map((r) => {
        const pct = computeSharePct(r.count, total) ?? 0;
        return (
          <div key={r.label} className="cw-analytics-bar-row">
            <div className="cw-analytics-bar-head">
              <span className="cw-analytics-bar-label">{r.label}</span>
              <span className="cw-analytics-bar-val cw-tabular">
                {r.count.toLocaleString()}
                <span className="cw-analytics-bar-pct">{pct.toFixed(0)}%</span>
              </span>
            </div>
            <div className="cw-analytics-bar-track">
              <div
                className="cw-analytics-bar-fill"
                style={{ width: `${Math.max(pct, 2)}%`, background: r.colorVar || "var(--brand-primary)" }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

const PolicyDonut: React.FC<{
  rows: Array<{ policy: string; count: number }>;
}> = ({ rows }) => {
  const total = rows.reduce((s, r) => s + r.count, 0);
  if (rows.length === 0 || total === 0) {
    return <EmptyState title="No rooms" description="No room access data yet." />;
  }
  const palette = ["var(--brand-primary)", "var(--viz-amber)", "var(--viz-teal)", "var(--viz-pink)"];
  const r = 46;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="cw-analytics-donut-wrap">
      <svg width="124" height="124" viewBox="0 0 124 124" role="img" aria-label={`Room access: ${total} total`}>
        <circle cx="62" cy="62" r={r} fill="none" stroke="var(--bg-elevated)" strokeWidth="14" />
        {rows.map((item, idx) => {
          const frac = item.count / total;
          const dash = frac * circumference;
          const seg = (
            <circle
              key={item.policy}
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
        <text x="62" y="59" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--text-heading)">
          {total}
        </text>
        <text x="62" y="75" textAnchor="middle" fontSize="10" fill="var(--text-muted)">
          ROOMS
        </text>
      </svg>

      <div style={{ flex: 1, minWidth: 140, display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
        {rows.map((item, idx) => {
          const pct = computeSharePct(item.count, total) ?? 0;
          return (
            <div key={item.policy} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--text-primary)" }}>
                <span style={{ width: 9, height: 9, borderRadius: "var(--radius-pill)", background: palette[idx % palette.length] }} />
                {formatPolicyLabel(item.policy)}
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

export const AnalyticsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canReadUsers = hasPermission("users:read");
  const canReadAudit = hasPermission("audit:read");
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawDays = searchParams.get("days") || "30";
  const days: WindowKey = VALID_WINDOWS.has(rawDays as WindowKey) ? (rawDays as WindowKey) : "30";
  const rawChart = searchParams.get("chart") || "area";
  const chartMode: ChartMode = VALID_CHARTS.has(rawChart as ChartMode) ? (rawChart as ChartMode) : "area";
  const rawTab = searchParams.get("tab") || "overview";
  const tab: AnalyticsTab = VALID_TABS.has(rawTab as AnalyticsTab) ? (rawTab as AnalyticsTab) : "overview";

  const updateParam = (key: string, value: string, defaultValue: string, replace = true) => {
    const params = new URLSearchParams(searchParams);
    if (value === defaultValue) params.delete(key);
    else params.set(key, value);
    setSearchParams(params, { replace });
  };

  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useStaggerChildren(gridRef, ":scope > *", { y: 10, duration: 0.28, stagger: 0.04, key: tab });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<AnalyticsPayload>(`/api/admin/analytics?days=${days}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["analytics", "overview", "users", "rooms", "moderation", "emails", "subscriptions", "audit"], () => {
    void load();
  });

  const signupsTotal = data?.series.signups.reduce((s, p) => s + p.count, 0) ?? 0;
  const messagesTotal = data?.series.messagesSent?.reduce((s, p) => s + p.count, 0) ?? 0;
  const windowLabel = days === "365" ? "1y" : `${days}d`;
  const signupBuckets = useMemo(() => bucketPoints(data?.series.signups ?? [], 5), [data?.series.signups]);

  const exportCsv = () => {
    if (!data) return;
    const roomsMap = new Map(data.series.roomsCreated.map((p) => [p.day, p.count]));
    const msgMap = new Map((data.series.messagesSent ?? []).map((p) => [p.day, p.count]));
    const lines = [
      ["date", "signups", "rooms_created", "messages_sent"].join(","),
      ...data.series.signups.map((p) =>
        [csvCell(p.day), csvCell(p.count), csvCell(roomsMap.get(p.day) ?? 0), csvCell(msgMap.get(p.day) ?? 0)].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cowatch-analytics-${windowLabel}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`Exported cowatch-analytics-${windowLabel}.csv`, { title: "Export complete" });
  };

  const totalHostRooms =
    data?.summary?.totalRooms ?? data?.breakdowns.roomsByStatus.reduce((s, r) => s + r.count, 0) ?? 0;

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="Platform performance, usage, and community insights."
        breadcrumbs={<Breadcrumbs items={[{ label: "Analytics" }]} />}
        actions={
          <>
            <SegmentedControl<WindowKey>
              ariaLabel="Analytics window"
              value={days}
              onChange={(v) => updateParam("days", v, "30", true)}
              options={[
                { value: "7", label: "7d" },
                { value: "30", label: "30d" },
                { value: "90", label: "90d" },
                { value: "365", label: "1y" },
              ]}
            />
            <SegmentedControl<ChartMode>
              ariaLabel="Chart style"
              value={chartMode}
              onChange={(v) => updateParam("chart", v, "area", true)}
              options={[
                { value: "area", label: "Area", icon: <TrendingUp size={13} /> },
                { value: "bar", label: "Bars", icon: <BarChart3 size={13} /> },
              ]}
            />
            <Button size="sm" leftIcon={<Download size={14} />} onClick={exportCsv} disabled={!data || loading}>
              Export
            </Button>
            <Button size="sm" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {!error && (
        <div ref={gridRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          <Tabs<AnalyticsTab>
            ariaLabel="Analytics sections"
            value={tab}
            onChange={(next) => updateParam("tab", next, "overview", false)}
            options={[
              { value: "overview", label: "Overview", icon: <Layers size={14} /> },
              { value: "users", label: "Users", icon: <Users size={14} /> },
              { value: "rooms", label: "Rooms", icon: <Monitor size={14} /> },
              { value: "engagement", label: "Engagement", icon: <Activity size={14} /> },
              { value: "safety", label: "Reports & Safety", icon: <Shield size={14} /> },
              { value: "system", label: "System", icon: <MessageSquare size={14} /> },
            ]}
          />

          <div className="cw-kpi-strip-5">
            <MetricCard
              label="Total Users"
              value={data?.summary?.totalUsers ?? 0}
              meta={`${signupsTotal} joined (${windowLabel})`}
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.signups.changePct,
                      label: `vs. prev ${windowLabel}`,
                      fallbackText: data.trends.signups.current ? `+${data.trends.signups.current}` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label="Total Rooms"
              value={data?.summary?.totalRooms ?? 0}
              meta={`${data?.summary?.activeRooms ?? 0} active now`}
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.roomsCreated.changePct,
                      label: `vs. prev ${windowLabel}`,
                      fallbackText: data.trends.roomsCreated.current ? `+${data.trends.roomsCreated.current}` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label={`Active Users (${windowLabel})`}
              value={data?.summary?.activeUsersWindow ?? 0}
              meta={`${data?.summary?.liveSessions ?? 0} live sessions`}
              loading={loading}
            />
            <MetricCard
              label={`Chat Messages (${windowLabel})`}
              value={messagesTotal}
              meta={`${data?.summary?.totalMessages ?? 0} all time`}
              loading={loading}
              trend={
                data?.trends?.messagesSent
                  ? {
                      pct: data.trends.messagesSent.changePct,
                      label: `vs. prev ${windowLabel}`,
                      fallbackText: data.trends.messagesSent.current ? `+${data.trends.messagesSent.current}` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label="Open Reports"
              value={data?.summary?.openReports ?? 0}
              meta={`${data?.summary?.totalReports ?? 0} total filed`}
              loading={loading}
              trend={
                data?.trends?.reports
                  ? {
                      pct: data.trends.reports.changePct,
                      label: `vs. prev ${windowLabel}`,
                      invert: true,
                      fallbackText: data.trends.reports.current ? `+${data.trends.reports.current}` : "0 new",
                    }
                  : undefined
              }
            />
          </div>

          {tab === "overview" && (
            <>
              <div className="cw-grid-1-5-1">
                <ChartContainer title="User Signups" subtitle={`Daily new accounts over the last ${windowLabel}`}>
                  {loading ? (
                    <Skeleton height={210} />
                  ) : (
                    <InteractiveSeriesChart
                      points={data?.series.signups ?? []}
                      colorVar="var(--brand-primary)"
                      label="signups"
                      mode={chartMode}
                    />
                  )}
                </ChartContainer>

                <ChartContainer title="Room Activity" subtitle="Access settings across all rooms">
                  {loading ? <Skeleton height={160} /> : <PolicyDonut rows={data?.breakdowns.roomsByPolicy ?? []} />}
                </ChartContainer>

                <ChartContainer title="Reports by Type" subtitle="Safety reports grouped by category">
                  {loading ? (
                    <Skeleton height={160} />
                  ) : (
                    <BreakdownBars
                      emptyTitle="No reports filed"
                      rows={(data?.breakdowns.reportsByCategory ?? []).map((r, idx) => ({
                        label: formatCategoryLabel(r.category),
                        count: r.count,
                        colorVar:
                          idx === 0
                            ? "var(--brand-primary)"
                            : idx === 1
                              ? "var(--viz-amber)"
                              : "var(--viz-teal)",
                      }))}
                    />
                  )}
                </ChartContainer>
              </div>

              <div className="cw-grid-3">
                <ChartContainer title="Top Room Hosts" subtitle="Members with the most watch rooms">
                  {loading ? (
                    <Skeleton height={160} />
                  ) : (data?.breakdowns.topHosts?.length ?? 0) === 0 ? (
                    <EmptyState title="No hosts yet" description="Hosts will appear once rooms are created." />
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                      {(data?.breakdowns.topHosts ?? []).map((host, idx) => (
                        <button
                          key={host.ownerId}
                          type="button"
                          className="cw-analytics-host-row"
                          disabled={!canReadUsers}
                          onClick={() => navigate(`/users/${encodeURIComponent(host.ownerId)}`)}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                            <span className="cw-analytics-host-rank">{idx + 1}</span>
                            <Avatar name={host.label} size="sm" />
                            <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {host.label}
                            </span>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                            {host.activeCount > 0 && <StatusBadge tone="success" value="active" label={`${host.activeCount} live`} />}
                            <span className="cw-tabular" style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", fontSize: "var(--text-sm)" }}>
                              {host.roomCount}
                            </span>
                            <span className="cw-tabular" style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)" }}>
                              ({(computeSharePct(host.roomCount, totalHostRooms) ?? 0).toFixed(0)}%)
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </ChartContainer>

                <ChartContainer title="User Growth" subtitle={`Grouped across the last ${windowLabel}`}>
                  {loading ? <Skeleton height={160} /> : <BucketedBarChart buckets={signupBuckets} unit="signups" />}
                </ChartContainer>

                <ChartContainer
                  title="Recent Activity"
                  subtitle="Latest updates across members and rooms"
                  actions={
                    canReadAudit ? (
                      <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => navigate("/audit-logs")}>
                        View All
                      </Button>
                    ) : undefined
                  }
                >
                  {loading ? (
                    <Skeleton height={160} />
                  ) : (data?.recentActivity?.length ?? 0) === 0 ? (
                    <EmptyState title="No recent activity" description="New member and room events will appear here." />
                  ) : (
                    <div className="cw-activity-list">
                      {(data?.recentActivity ?? []).slice(0, 5).map((item) => (
                        <div key={`${item.kind}-${item.id}`} className="cw-activity-row">
                          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                            <span className="cw-activity-icon" aria-hidden="true">
                              {item.kind === "user" ? (
                                <UserPlus size={14} />
                              ) : item.kind === "room" ? (
                                <Monitor size={14} />
                              ) : (
                                <Flag size={14} />
                              )}
                            </span>
                            <span style={{ color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {formatActivityTitle(item)}
                            </span>
                          </div>
                          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", flexShrink: 0 }}>
                            {formatDate(item.created_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </ChartContainer>
              </div>
            </>
          )}

          {tab === "users" && (
            <div className="cw-grid-2-1">
              <ChartContainer title="Cumulative User Growth" subtitle={`Running total inside the ${windowLabel} window`}>
                {loading ? (
                  <Skeleton height={220} />
                ) : (
                  <InteractiveSeriesChart
                    points={data?.series.signups ?? []}
                    colorVar="var(--brand-primary)"
                    label="signups"
                    mode="area"
                    cumulative
                  />
                )}
              </ChartContainer>
              <ChartContainer title="Plan Distribution" subtitle="Accounts assigned to each plan">
                {loading ? (
                  <Skeleton height={180} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No plans assigned"
                    rows={(data?.breakdowns.plans ?? []).map((p) => ({
                      label: p.plan_id.replace(/\b\w/g, (c) => c.toUpperCase()),
                      count: p.count,
                      colorVar: "var(--brand-primary)",
                    }))}
                  />
                )}
              </ChartContainer>
              <MetricCard
                label="Verified Accounts"
                value={data?.summary?.verificationRate !== null && data?.summary?.verificationRate !== undefined ? `${data.summary.verificationRate}%` : "—"}
                meta={`${data?.summary?.verifiedUsers ?? 0} of ${data?.summary?.totalUsers ?? 0} verified`}
                loading={loading}
              />
              <MetricCard
                label="Active in Last 24h"
                value={data?.summary?.activeUsers24h ?? 0}
                meta={`${data?.summary?.liveSessions ?? 0} open sessions right now`}
                loading={loading}
              />
            </div>
          )}

          {tab === "rooms" && (
            <div className="cw-grid-2-1">
              <ChartContainer title="Rooms Created" subtitle={`Daily watch rooms over the last ${windowLabel}`}>
                {loading ? (
                  <Skeleton height={220} />
                ) : (
                  <InteractiveSeriesChart
                    points={data?.series.roomsCreated ?? []}
                    colorVar="var(--viz-teal)"
                    label="rooms"
                    mode={chartMode}
                  />
                )}
              </ChartContainer>
              <ChartContainer title="Rooms by Status" subtitle="Distribution across room states">
                {loading ? (
                  <Skeleton height={180} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No rooms"
                    rows={(data?.breakdowns.roomsByStatus ?? []).map((r) => ({
                      label: r.status.replace(/\b\w/g, (c) => c.toUpperCase()),
                      count: r.count,
                      colorVar:
                        r.status === "active"
                          ? "var(--status-success-fg)"
                          : r.status === "expired" || r.status === "ended"
                            ? "var(--text-muted)"
                            : "var(--brand-primary)",
                    }))}
                  />
                )}
              </ChartContainer>
              <ChartContainer title="Cumulative Rooms" subtitle={`Running total inside the ${windowLabel} window`}>
                {loading ? (
                  <Skeleton height={200} />
                ) : (
                  <InteractiveSeriesChart
                    points={data?.series.roomsCreated ?? []}
                    colorVar="var(--viz-teal)"
                    label="rooms"
                    mode="area"
                    cumulative
                  />
                )}
              </ChartContainer>
              <ChartContainer title="Access Settings" subtitle="Open vs. protected rooms">
                {loading ? <Skeleton height={160} /> : <PolicyDonut rows={data?.breakdowns.roomsByPolicy ?? []} />}
              </ChartContainer>
            </div>
          )}

          {tab === "engagement" && (
            <div className="cw-grid-2-1">
              <ChartContainer title="Chat Messages" subtitle={`Daily messages sent over the last ${windowLabel}`}>
                {loading ? (
                  <Skeleton height={220} />
                ) : (
                  <InteractiveSeriesChart
                    points={data?.series.messagesSent ?? []}
                    colorVar="var(--viz-amber)"
                    label="messages"
                    mode={chartMode}
                  />
                )}
              </ChartContainer>
              <ChartContainer title="Feedback Pipeline" subtitle="Member feedback status breakdown">
                {loading ? (
                  <Skeleton height={180} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No feedback submitted"
                    rows={[
                      { label: "New", count: data?.feedback.newCount ?? 0, colorVar: "var(--viz-amber)" },
                      { label: "Actioned", count: data?.feedback.actionedCount ?? 0, colorVar: "var(--status-success-fg)" },
                      {
                        label: "Reviewed",
                        count: Math.max(0, (data?.feedback.total ?? 0) - (data?.feedback.newCount ?? 0) - (data?.feedback.actionedCount ?? 0)),
                        colorVar: "var(--text-muted)",
                      },
                    ]}
                  />
                )}
              </ChartContainer>
              <MetricCard
                label="Average Feedback Rating"
                value={data?.feedback.avgRating !== null && data?.feedback.avgRating !== undefined ? `${data.feedback.avgRating} / 5` : "—"}
                meta={`${data?.feedback.total ?? 0} total submissions`}
                loading={loading}
              />
              <MetricCard
                label="Permanent Rooms"
                value={data?.summary?.permanentRooms ?? 0}
                meta="Saved recurring rooms"
                loading={loading}
                trend={
                  data?.summary
                    ? {
                        pct: computeSharePct(data.summary.permanentRooms, data.summary.totalRooms),
                        label: "of rooms",
                        isShare: true,
                      }
                    : undefined
                }
              />
            </div>
          )}

          {tab === "safety" && (
            <div className="cw-grid-3">
              <ChartContainer title="Reports by Status" subtitle="Open, in review, and resolved">
                {loading ? (
                  <Skeleton height={160} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No safety reports"
                    rows={(data?.breakdowns.reportsByStatus ?? []).map((r) => ({
                      label: r.status.replace(/\b\w/g, (c) => c.toUpperCase()),
                      count: r.count,
                      colorVar:
                        r.status === "resolved"
                          ? "var(--status-success-fg)"
                          : r.status === "pending"
                            ? "var(--status-warning-fg)"
                            : "var(--brand-primary)",
                    }))}
                  />
                )}
              </ChartContainer>
              <ChartContainer title="Reports by Type" subtitle="Breakdown by report category">
                {loading ? (
                  <Skeleton height={160} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No safety reports"
                    rows={(data?.breakdowns.reportsByCategory ?? []).map((r) => ({
                      label: formatCategoryLabel(r.category),
                      count: r.count,
                      colorVar: "var(--brand-primary)",
                    }))}
                  />
                )}
              </ChartContainer>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <MetricCard
                  label="Open Reports"
                  value={data?.summary?.openReports ?? 0}
                  meta="Awaiting review or action"
                  loading={loading}
                />
                <MetricCard
                  label="Active Room Restrictions"
                  value={data?.summary?.totalBans ?? 0}
                  meta="Recorded bans across rooms"
                  loading={loading}
                />
              </div>
            </div>
          )}

          {tab === "system" && (
            <div className="cw-grid-2-1">
              <ChartContainer title="Email Delivery Breakdown" subtitle="Delivery outcome across queued messages">
                {loading ? (
                  <Skeleton height={180} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No emails sent yet"
                    rows={(data?.breakdowns.emailsByStatus ?? []).map((e) => ({
                      label: e.status.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
                      count: e.count,
                      colorVar:
                        e.status === "SENT"
                          ? "var(--status-success-fg)"
                          : e.status === "FAILED"
                            ? "var(--status-danger-fg)"
                            : "var(--viz-amber)",
                    }))}
                  />
                )}
              </ChartContainer>
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <MetricCard
                  label="Email Delivery Rate"
                  value={data?.emailDeliveryRate !== null && data?.emailDeliveryRate !== undefined ? `${data.emailDeliveryRate}%` : "—"}
                  meta="Successfully delivered emails"
                  loading={loading}
                  trend={data?.trends ? { pct: data.trends.emailDeliveryRate.changePts, label: `vs. prev ${windowLabel}` } : undefined}
                />
                <MetricCard
                  label="Live Sessions"
                  value={data?.summary?.liveSessions ?? 0}
                  meta={`${data?.summary?.activeUsers24h ?? 0} active in past 24h`}
                  loading={loading}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
