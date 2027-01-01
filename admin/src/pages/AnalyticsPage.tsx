import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BarChart3, Download, RefreshCw, TrendingUp } from "lucide-react";
import { adminFetch } from "../lib/api";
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
    emailDeliveryRate: { current: number | null; previous: number | null; changePts: number | null };
    feedbackAvgRating: { current: number | null; previous: number | null; changePct: number | null };
  };
  breakdowns: {
    roomsByStatus: Array<{ status: string; count: number }>;
    roomsByPolicy: Array<{ policy: string; count: number }>;
    reportsByStatus: Array<{ status: string; count: number }>;
    emailsByStatus: Array<{ status: string; count: number }>;
    plans: Array<{ plan_id: string; count: number }>;
    topHosts?: TopHostRow[];
  };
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
type AnalyticsTab = "overview" | "growth" | "operations";

const VALID_WINDOWS = new Set<WindowKey>(["7", "30", "90", "365"]);
const VALID_CHARTS = new Set<ChartMode>(["area", "bar"]);
const VALID_TABS = new Set<AnalyticsTab>(["overview", "growth", "operations"]);

function formatShortDate(isoDay: string): string {
  const parts = isoDay.split("-");
  if (parts.length !== 3) return isoDay;
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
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

  const series = useMemo(
    () => (cumulative ? toCumulative(points) : points),
    [points, cumulative],
  );
  const cumulativeTotals = useMemo(() => toCumulative(points), [points]);
  const rawTotal = useMemo(() => points.reduce((s, p) => s + p.count, 0), [points]);

  if (series.length === 0) {
    return <EmptyState title={`No ${label} data`} description="Data will appear once activity is recorded." />;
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
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
              >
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
            <path
              d={linePath}
              fill="none"
              stroke={colorVar}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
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
                <span className="cw-analytics-bar-pct">{pct.toFixed(1)}%</span>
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
    return <EmptyState title="No rooms" description="No access policy data yet." />;
  }
  const palette = ["var(--brand-primary)", "var(--viz-teal)", "var(--viz-amber)", "var(--viz-pink)"];
  const r = 46;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="cw-analytics-donut-wrap">
      <svg width="124" height="124" viewBox="0 0 124 124" role="img" aria-label={`Room access policies: ${total} total`}>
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

      <div style={{ flex: 1, minWidth: 150, display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
        {rows.map((item, idx) => {
          const pct = computeSharePct(item.count, total) ?? 0;
          return (
            <div key={item.policy} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, textTransform: "capitalize", color: "var(--text-primary)" }}>
                <span style={{ width: 9, height: 9, borderRadius: "var(--radius-pill)", background: palette[idx % palette.length] }} />
                {item.policy}
              </span>
              <span className="cw-tabular" style={{ color: "var(--text-heading)", fontWeight: "var(--weight-semibold)" }}>
                {item.count} <span style={{ color: "var(--text-muted)", fontWeight: "var(--weight-regular)" }}>({pct.toFixed(1)}%)</span>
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

  const signupsTotal = data?.series.signups.reduce((s, p) => s + p.count, 0) ?? 0;
  const roomsTotal = data?.series.roomsCreated.reduce((s, p) => s + p.count, 0) ?? 0;
  const messagesTotal = data?.series.messagesSent?.reduce((s, p) => s + p.count, 0) ?? 0;
  const windowLabel = days === "365" ? "1y" : `${days}d`;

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
    toast.success(`Exported cowatch-analytics-${windowLabel}.csv`, { title: "CSV exported" });
  };

  const totalHostRooms = data?.summary?.totalRooms ?? data?.breakdowns.roomsByStatus.reduce((s, r) => s + r.count, 0) ?? 0;

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="Real-time PostgreSQL rollups for growth, engagement, rooms, and delivery"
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
              Export CSV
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
          {/* Primary KPI Row */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)" }}>
            <MetricCard
              label={`New Users (${windowLabel})`}
              value={signupsTotal}
              meta={`${data?.summary?.totalUsers ?? signupsTotal} total accounts`}
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.signups.changePct,
                      label: `vs. prev ${windowLabel}`,
                      fallbackText: data.trends.signups.current ? `+${data.trends.signups.current} new` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label={`Rooms Created (${windowLabel})`}
              value={roomsTotal}
              meta={`${data?.summary?.totalRooms ?? roomsTotal} total · ${data?.summary?.activeRooms ?? 0} active`}
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.roomsCreated.changePct,
                      label: `vs. prev ${windowLabel}`,
                      fallbackText: data.trends.roomsCreated.current ? `+${data.trends.roomsCreated.current} new` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label={`Messages (${windowLabel})`}
              value={messagesTotal}
              meta={`${data?.summary?.totalMessages ?? messagesTotal} total chat messages`}
              loading={loading}
              trend={
                data?.trends?.messagesSent
                  ? {
                      pct: data.trends.messagesSent.changePct,
                      label: `vs. prev ${windowLabel}`,
                      fallbackText: data.trends.messagesSent.current ? `+${data.trends.messagesSent.current} new` : "—",
                    }
                  : undefined
              }
            />
            <MetricCard
              label="Verification Rate"
              value={
                data?.summary?.verificationRate !== null && data?.summary?.verificationRate !== undefined
                  ? `${data.summary.verificationRate}%`
                  : "N/A"
              }
              meta={
                data?.summary
                  ? `${data.summary.verifiedUsers} of ${data.summary.totalUsers} verified`
                  : "Verified accounts"
              }
              loading={loading}
              trend={
                data?.trends
                  ? {
                      pct: data.trends.emailDeliveryRate.changePts,
                      label: "email rate delta",
                    }
                  : undefined
              }
            />
          </div>

          <Tabs<AnalyticsTab>
            ariaLabel="Analytics sections"
            value={tab}
            onChange={(next) => updateParam("tab", next, "overview", false)}
            options={[
              { value: "overview", label: "Overview" },
              { value: "growth", label: "Growth Curves" },
              { value: "operations", label: "Operations & Quality" },
            ]}
          />

          {tab === "overview" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: "var(--space-4)" }}>
                <ChartContainer title="User Signups" subtitle={`Daily signups over the last ${windowLabel}`}>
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
                <ChartContainer title="Rooms Created" subtitle={`Daily rooms created over the last ${windowLabel}`}>
                  {loading ? (
                    <Skeleton height={210} />
                  ) : (
                    <InteractiveSeriesChart
                      points={data?.series.roomsCreated ?? []}
                      colorVar="var(--viz-teal)"
                      label="rooms"
                      mode={chartMode}
                    />
                  )}
                </ChartContainer>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "var(--space-4)" }}>
                <ChartContainer title="Access Policy" subtitle="Open vs. passcode protected rooms">
                  {loading ? <Skeleton height={130} /> : <PolicyDonut rows={data?.breakdowns.roomsByPolicy ?? []} />}
                </ChartContainer>

                <ChartContainer title="Rooms by Status" subtitle="Lifecycle distribution across all rooms">
                  {loading ? (
                    <Skeleton height={130} />
                  ) : (
                    <BreakdownBars
                      emptyTitle="No rooms"
                      rows={(data?.breakdowns.roomsByStatus ?? []).map((r) => ({
                        label: r.status,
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

                <ChartContainer title="Top Room Hosts" subtitle="Accounts with the most created rooms">
                  {loading ? (
                    <Skeleton height={130} />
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
              </div>
            </>
          )}

          {tab === "growth" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: "var(--space-4)" }}>
              <ChartContainer title="Cumulative Signups" subtitle={`Running total inside the ${windowLabel} window`}>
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
              <ChartContainer title="Cumulative Rooms Created" subtitle={`Running total inside the ${windowLabel} window`}>
                {loading ? (
                  <Skeleton height={220} />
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
              <ChartContainer title="Chat Messages Activity" subtitle={`Daily messages sent over the last ${windowLabel}`}>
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
              <ChartContainer title="Subscription Plan Distribution" subtitle="Accounts assigned to each plan">
                {loading ? (
                  <Skeleton height={160} />
                ) : (
                  <BreakdownBars
                    emptyTitle="No plans assigned"
                    rows={(data?.breakdowns.plans ?? []).map((p) => ({
                      label: p.plan_id,
                      count: p.count,
                      colorVar: "var(--brand-primary)",
                    }))}
                  />
                )}
              </ChartContainer>
            </div>
          )}

          {tab === "operations" && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)" }}>
                <MetricCard
                  label="Email Delivery Rate"
                  value={data?.emailDeliveryRate !== null && data?.emailDeliveryRate !== undefined ? `${data.emailDeliveryRate}%` : "N/A"}
                  meta="Sent / (Sent + Failed)"
                  loading={loading}
                  trend={data?.trends ? { pct: data.trends.emailDeliveryRate.changePts, label: `vs. prev ${windowLabel}` } : undefined}
                />
                <MetricCard
                  label="Avg Feedback Rating"
                  value={data?.feedback.avgRating !== null && data?.feedback.avgRating !== undefined ? `${data.feedback.avgRating} / 5` : "N/A"}
                  meta={`${data?.feedback.total ?? 0} total submissions`}
                  loading={loading}
                  trend={data?.trends ? { pct: data.trends.feedbackAvgRating.changePct, label: `vs. prev ${windowLabel}` } : undefined}
                />
                <MetricCard
                  label="Permanent Rooms"
                  value={data?.summary?.permanentRooms ?? 0}
                  meta="Saved long-lived rooms"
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
                <MetricCard
                  label="Active Room Bans"
                  value={data?.summary?.totalBans ?? 0}
                  meta="Recorded across all rooms"
                  loading={loading}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "var(--space-4)" }}>
                <ChartContainer title="Email Outbox Breakdown">
                  {loading ? (
                    <Skeleton height={130} />
                  ) : (
                    <BreakdownBars
                      emptyTitle="No outbox jobs"
                      rows={(data?.breakdowns.emailsByStatus ?? []).map((e) => ({
                        label: e.status.toLowerCase(),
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

                <ChartContainer title="Moderation Reports">
                  {loading ? (
                    <Skeleton height={130} />
                  ) : (
                    <BreakdownBars
                      emptyTitle="No abuse reports"
                      rows={(data?.breakdowns.reportsByStatus ?? []).map((r) => ({
                        label: r.status,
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

                <ChartContainer title="Feedback Pipeline">
                  {loading ? (
                    <Skeleton height={130} />
                  ) : (
                    <BreakdownBars
                      emptyTitle="No feedback submissions"
                      rows={[
                        { label: "New", count: data?.feedback.newCount ?? 0, colorVar: "var(--viz-amber)" },
                        { label: "Actioned", count: data?.feedback.actionedCount ?? 0, colorVar: "var(--status-success-fg)" },
                        {
                          label: "Other / Reviewed",
                          count: Math.max(0, (data?.feedback.total ?? 0) - (data?.feedback.newCount ?? 0) - (data?.feedback.actionedCount ?? 0)),
                          colorVar: "var(--text-muted)",
                        },
                      ]}
                    />
                  )}
                </ChartContainer>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
