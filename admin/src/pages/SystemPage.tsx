import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  ChevronRight,
  Clock,
  Cpu,
  Gauge,
  Layers,
  Radio,
  RefreshCw,
  Server,
} from "lucide-react";
import { adminFetch, formatBytes, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import {
  ChartContainer,
  DataSummary,
  DataTable,
  EmptyState,
  MetricCard,
  StatusBadge,
  type ColumnDef,
} from "../components/data-display";
import { Alert, ErrorState, ProgressIndicator, Skeleton, useToast } from "../components/feedback";
import { HealthIndicator, ServiceStatus, type HealthState } from "../components/operational";
import type { SystemHealthData } from "../types";

type SystemTab = "overview" | "services" | "performance" | "realtime" | "tasks" | "events";
const VALID_TABS = new Set<SystemTab>(["overview", "services", "performance", "realtime", "tasks", "events"]);
type CronJobRow = NonNullable<SystemHealthData["database"]["cronJobs"]>[number];
type EventRow = NonNullable<SystemHealthData["recentEvents"]>[number];

function toHealthState(raw: string | null | undefined): HealthState {
  const v = (raw || "").toLowerCase();
  if (["ok", "healthy", "up", "configured", "ready", "connected", "online", "active", "relay"].includes(v)) return "healthy";
  if (["degraded", "stun_only", "stun-only", "warn", "warning", "partial"].includes(v)) return "degraded";
  if (["down", "error", "unhealthy", "failed", "disconnected", "offline", "unreachable"].includes(v)) return "down";
  return "unknown";
}

function humanStateLabel(state: HealthState): string {
  if (state === "healthy") return "Operational";
  if (state === "degraded") return "Limited";
  if (state === "down") return "Unreachable";
  return "Unknown";
}

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h`;
  }
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${seconds % 60}s`;
}

function formatEventName(raw: string): string {
  return raw
    .replace(/\./g, " ")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatLocalHourLabel(hourKey: string, fallback: string): string {
  const d = new Date(`${hourKey}:00:00Z`);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleTimeString(undefined, { hour: "numeric" });
}

const MiniLineArea: React.FC<{
  labels: string[];
  values: Array<number | null>;
  colorVar: string;
  unit: string;
}> = ({ labels, values, colorVar, unit }) => {
  const gradId = useId().replace(/:/g, "");
  const numericValues = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const hasData = numericValues.some((v) => v > 0);
  if (!hasData) {
    return (
      <EmptyState
        title={`No ${unit} recorded yet`}
        description="Data fills in automatically as traffic reaches the server."
      />
    );
  }
  const maxVal = Math.max(1, ...numericValues);
  const w = 440;
  const h = 155;
  const padL = 32;
  const padR = 8;
  const padT = 12;
  const padB = 10;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const baseY = padT + plotH;

  // Build contiguous segments so missing/unrecorded hours do not appear as misleading 0 values.
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      return;
    }
    current.push({
      x: values.length === 1 ? padL + plotW / 2 : padL + (i / (values.length - 1)) * plotW,
      y: baseY - (v / maxVal) * plotH,
    });
  });
  if (current.length > 0) segments.push(current);

  const buildPaths = (pts: Array<{ x: number; y: number }>) => {
    if (pts.length === 1) {
      return { line: "", area: "", dot: pts[0] };
    }
    let line = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      line += ` C ${mx.toFixed(2)} ${pts[i].y.toFixed(2)}, ${mx.toFixed(2)} ${pts[i + 1].y.toFixed(2)}, ${pts[i + 1].x.toFixed(2)} ${pts[i + 1].y.toFixed(2)}`;
    }
    const area = `${line} L ${pts[pts.length - 1].x.toFixed(2)} ${baseY} L ${pts[0].x.toFixed(2)} ${baseY} Z`;
    return { line, area, dot: null };
  };

  return (
    <div className="cw-analytics-chart-wrap">
      <svg className="cw-analytics-svg" viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colorVar} stopOpacity="0.28" />
            <stop offset="100%" stopColor={colorVar} stopOpacity="0.02" />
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
        {segments.map((seg, idx) => {
          const { line, area, dot } = buildPaths(seg);
          return dot ? (
            <circle key={idx} cx={dot.x} cy={dot.y} r="4" fill={colorVar} />
          ) : (
            <g key={idx}>
              <path d={area} fill={`url(#${gradId})`} />
              <path d={line} fill="none" stroke={colorVar} strokeWidth="2.3" strokeLinecap="round" />
            </g>
          );
        })}
      </svg>
      <div className="cw-analytics-axis">
        <span>{labels[0]}</span>
        <span>{labels[Math.floor(labels.length / 2)]}</span>
        <span>{labels[labels.length - 1]}</span>
      </div>
    </div>
  );
};

const CRON_COLUMNS: ColumnDef<CronJobRow>[] = [
  { key: "name", header: "Task Name", render: (j) => <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>{formatEventName(j.jobname)}</span> },
  { key: "schedule", header: "Schedule", render: (j) => <span className="cw-mono">{j.schedule}</span> },
  { key: "status", header: "Status", render: (j) => <StatusBadge value={j.active ? "active" : "inactive"} label={j.active ? "Active" : "Paused"} /> },
];

const EVENT_COLUMNS: ColumnDef<EventRow>[] = [
  {
    key: "time",
    header: "Time",
    render: (e) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(e.created_at)}</span>,
  },
  {
    key: "event",
    header: "Event",
    render: (e) => <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>{formatEventName(e.event)}</span>,
  },
  {
    key: "source",
    header: "Area",
    render: (e) => <StatusBadge tone="brand" value={e.source === "admin" ? "Operations" : "Rooms"} />,
  },
  {
    key: "status",
    header: "Status",
    render: (e) => <StatusBadge value={e.status} label={e.status === "success" ? "Success" : "Info"} />,
  },
  {
    key: "detail",
    header: "Details",
    render: (e) => <span style={{ color: "var(--text-secondary)", fontSize: "var(--text-sm)" }}>{e.detail || "—"}</span>,
  },
];

export const SystemPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canReadAudit = hasPermission("audit:read");
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") || "overview";
  const tab: SystemTab = VALID_TABS.has(rawTab as SystemTab) ? (rawTab as SystemTab) : "overview";
  const setTab = (next: SystemTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "overview") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: false });
  };

  const [data, setData] = useState<SystemHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: tab });

  const load = useCallback(async (manual = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<SystemHealthData>("/api/admin/system/health");
      setData(res);
      if (manual) toast.info("Health checks refreshed.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load system status";
      setError(msg);
      if (manual) toast.error(msg, { title: "Check failed" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["system", "rooms", "audit", "access"], () => {
    void load(false);
  });

  const services = useMemo(() => {
    if (!data) return [];
    const lat = data.redis.latencies;
    const list: Array<{ name: string; state: HealthState; latencyMs: number | null; detail?: string }> = [
      {
        name: "Core Service",
        state: toHealthState(data.api.status),
        latencyMs: null,
        detail: `Uptime ${formatUptime(data.api.uptimeSeconds)}`,
      },
      {
        name: "Data Store",
        state: toHealthState(data.database.status),
        latencyMs: data.database.latencyMs ?? null,
        detail: data.database.connections !== undefined ? `${data.database.connections} active connections` : undefined,
      },
    ];

    if (data.redis.shared?.securitySharesCore) {
      list.push({
        name: "Live & Security Cache",
        state: toHealthState(data.redis.core),
        latencyMs: lat?.core ?? null,
        detail: "Room sync & rate limits",
      });
    } else {
      list.push({
        name: "Live Cache",
        state: toHealthState(data.redis.core),
        latencyMs: lat?.core ?? null,
        detail: "Room coordination",
      });
      list.push({
        name: "Security Cache",
        state: toHealthState(data.redis.security),
        latencyMs: lat?.security ?? null,
        detail: "Rate limits & protection",
      });
    }

    if (data.redis.shared?.metricsSharesEdge) {
      list.push({
        name: "Edge & Metrics Cache",
        state: toHealthState(data.redis.edge),
        latencyMs: lat?.edge ?? null,
        detail: "Fast reads & traffic stats",
      });
    } else {
      list.push({
        name: "Edge Cache",
        state: toHealthState(data.redis.edge),
        latencyMs: lat?.edge ?? null,
        detail: "Fast reads & presence",
      });
      list.push({
        name: "Metrics Cache",
        state: toHealthState(data.redis.metrics),
        latencyMs: lat?.metrics ?? null,
        detail: "Traffic & timing history",
      });
    }

    list.push({
      name: "Email Service",
      state: toHealthState(data.emailService.status),
      latencyMs: data.emailService.latencyMs ?? null,
      detail: data.emailService.latencyMs !== undefined ? `Checked in ${data.emailService.latencyMs} ms` : undefined,
    });
    list.push({
      name: "Video & Audio",
      state: toHealthState(data.turn.status),
      latencyMs: null,
      detail: data.turn.configured ? "Relay & direct enabled" : "Direct connections only",
    });

    return list;
  }, [data]);

  const onlineCount = services.filter((s) => s.state === "healthy").length;
  const overallState: HealthState =
    !data
      ? "unknown"
      : services.some((s) => s.state === "down")
        ? "down"
        : services.some((s) => s.state === "degraded")
          ? "degraded"
          : "healthy";

  const heapLimit = data?.memory.heapLimit && data.memory.heapLimit > 0 ? data.memory.heapLimit : data?.memory.heapTotal ?? 0;
  const heapPct = data && heapLimit > 0 ? Math.min(100, Math.round((data.memory.heapUsed / heapLimit) * 100)) : 0;
  const cpuPct =
    data?.system?.processCpuPct !== undefined
      ? Math.min(100, Math.round(data.system.processCpuPct))
      : data?.system
        ? Math.min(100, Math.round((data.system.loadAvg1m / Math.max(1, data.system.cpuCount)) * 100))
        : 0;
  const memUsed = data?.system?.usedMemBytes ?? (data?.system ? Math.max(0, data.system.totalMemBytes - data.system.freeMemBytes) : 0);
  const memTotal = data?.system?.totalMemBytes ?? 0;
  const memPct = data?.system ? Math.min(100, Math.round(data.system.usedMemPct)) : 0;

  const series = data?.apiMetrics?.series ?? [];
  const labels = series.map((s) => formatLocalHourLabel(s.hourKey, s.label));
  const reqValues = series.map((s) => s.requests);
  const latValues = series.map((s) => s.p95Ms);

  return (
    <div>
      <PageHeader
        title="System Operations"
        subtitle={`Monitor platform health, services, performance, and recent activity${data ? ` · Updated ${formatDate(data.checkedAt)}` : ""}`}
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "System" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load(true)} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {loading && !data && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }} role="status" aria-label="Loading system status">
          <div style={{ display: "flex", gap: "var(--space-3)", borderBottom: "1px solid var(--divider)", paddingBottom: "var(--space-2)" }}>
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} height={28} width={88} radius="var(--radius-pill)" />
            ))}
          </div>
          <div className="cw-kpi-strip-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="cw-card">
                <Skeleton height={12} width="55%" />
                <div style={{ marginTop: "var(--space-2)" }}><Skeleton height={24} width="65%" /></div>
                <div style={{ marginTop: "var(--space-2)" }}><Skeleton height={11} width="80%" /></div>
              </div>
            ))}
          </div>
          <div className="cw-grid-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="cw-card">
                <Skeleton height={16} width="55%" />
                <div style={{ marginTop: "var(--space-3)" }}><Skeleton height={150} /></div>
              </div>
            ))}
          </div>
          <div className="cw-grid-1-5-1">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="cw-card">
                <Skeleton height={16} width="50%" />
                <div style={{ marginTop: "var(--space-3)" }}><Skeleton height={120} /></div>
              </div>
            ))}
          </div>
        </div>
      )}

      {data && (
        <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          <Tabs<SystemTab>
            ariaLabel="System sections"
            value={tab}
            onChange={setTab}
            options={[
              { value: "overview", label: "Overview", icon: <Layers size={14} /> },
              { value: "services", label: "Services", icon: <Server size={14} /> },
              { value: "performance", label: "Performance", icon: <Gauge size={14} /> },
              { value: "realtime", label: "Live Activity", icon: <Radio size={14} /> },
              { value: "tasks", label: "Scheduled Tasks", icon: <Clock size={14} />, count: data.database.cronJobs?.length ?? 0 },
              { value: "events", label: "Events", icon: <Activity size={14} />, count: data.recentEvents?.length ?? 0 },
            ]}
          />

          <div className="cw-kpi-strip-6">
            <MetricCard
              label="System Health"
              value={humanStateLabel(overallState)}
              meta={`Uptime ${formatUptime(data.api.uptimeSeconds)}`}
            />
            <MetricCard
              label="Services Online"
              value={`${onlineCount} / ${services.length}`}
              meta="Core dependencies"
            />
            <MetricCard
              label="Open Sessions"
              value={data.realtime?.activeSessions ?? 0}
              meta={`${data.realtime?.activeUsers24h ?? 0} active (24h)`}
            />
            <MetricCard
              label="Live Rooms"
              value={data.realtime?.liveRooms ?? data.roomsInMemory}
              meta={`${data.realtime?.liveParticipants ?? 0} watching now`}
            />
            <MetricCard
              label="Requests (24h)"
              value={data.apiMetrics?.requests24h ?? 0}
              meta={
                data.apiMetrics?.persistent
                  ? "Across last 24 hours"
                  : `${data.apiMetrics?.totalRequests ?? 0} since restart`
              }
            />
            <MetricCard
              label="Error Rate"
              value={`${data.apiMetrics?.errorRatePct ?? 0}%`}
              meta={`${data.apiMetrics?.errors24h ?? 0} errors (24h)`}
            />
          </div>

          {tab === "overview" && (
            <>
              <div className="cw-grid-4">
                <ChartContainer title="Requests (24h)" subtitle="Hourly traffic volume">
                  <MiniLineArea labels={labels} values={reqValues} colorVar="var(--brand-primary)" unit="requests" />
                </ChartContainer>

                <ChartContainer title="Response Time" subtitle={data.apiMetrics?.p95Ms !== null && data.apiMetrics?.p95Ms !== undefined ? `Typical peak (24h): ${data.apiMetrics.p95Ms} ms` : "Awaiting traffic samples"}>
                  <MiniLineArea labels={labels} values={latValues} colorVar="var(--viz-teal)" unit="response times" />
                </ChartContainer>

                <ChartContainer title="Live Activity" subtitle="Active right now">
                  <div className="cw-kv-list">
                    <div className="cw-kv-row">
                      <span className="cw-kv-key">Open Sessions</span>
                      <span className="cw-kv-val cw-tabular">{data.realtime?.activeSessions ?? 0}</span>
                    </div>
                    <div className="cw-kv-row">
                      <span className="cw-kv-key">Live Rooms</span>
                      <span className="cw-kv-val cw-tabular">{data.realtime?.liveRooms ?? data.roomsInMemory}</span>
                    </div>
                    <div className="cw-kv-row">
                      <span className="cw-kv-key">Participants</span>
                      <span className="cw-kv-val cw-tabular">{data.realtime?.liveParticipants ?? 0}</span>
                    </div>
                    <div className="cw-kv-row">
                      <span className="cw-kv-key">Screen Shares</span>
                      <span className="cw-kv-val cw-tabular">{data.realtime?.screenShares ?? 0}</span>
                    </div>
                    <div className="cw-kv-row">
                      <span className="cw-kv-key">Active (24h)</span>
                      <span className="cw-kv-val cw-tabular">{data.realtime?.activeUsers24h ?? 0}</span>
                    </div>
                  </div>
                </ChartContainer>

                <ChartContainer title="Services" subtitle="Live health status">
                  <div className="cw-service-list">
                    {services.map((s) => (
                      <div key={s.name} className="cw-service-row">
                        <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>{s.name}</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <HealthIndicator state={s.state} label={humanStateLabel(s.state)} />
                          {s.latencyMs !== null && (
                            <span className="cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                              {s.latencyMs} ms
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </ChartContainer>
              </div>

              <div className="cw-grid-1-5-1">
                <ChartContainer
                  title="Recent System Events"
                  subtitle="Latest operations and room updates"
                  actions={
                    <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => setTab("events")}>
                      View All
                    </Button>
                  }
                >
                  {(data.recentEvents?.length ?? 0) === 0 ? (
                    <EmptyState title="No recent events" description="Operational and room events will appear here." />
                  ) : (
                    <div className="cw-activity-list">
                      {(data.recentEvents ?? []).slice(0, 5).map((ev) => (
                        <div key={`${ev.source}-${ev.id}`} className="cw-activity-row">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {formatEventName(ev.event)}
                            </div>
                            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{ev.detail || "—"}</div>
                          </div>
                          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", flexShrink: 0 }}>
                            {formatDate(ev.created_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </ChartContainer>

                <ChartContainer title="Resource Usage" subtitle="Current server capacity">
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                    <div className="cw-resource-row">
                      <div className="cw-resource-head">
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Cpu size={14} /> Processor Load</span>
                        <span className="cw-tabular">{cpuPct}%</span>
                      </div>
                      <ProgressIndicator value={cpuPct} />
                    </div>
                    <div className="cw-resource-row">
                      <div className="cw-resource-head">
                        <span>Server Memory</span>
                        <span className="cw-tabular">
                          {memTotal > 0 ? `${formatBytes(memUsed)} / ${formatBytes(memTotal)} · ` : ""}
                          {memPct}%
                        </span>
                      </div>
                      <ProgressIndicator value={memPct} />
                    </div>
                    <div className="cw-resource-row">
                      <div className="cw-resource-head">
                        <span>App Memory Usage</span>
                        <span className="cw-tabular">
                          {data && heapLimit > 0 ? `${formatBytes(data.memory.heapUsed)} / ${formatBytes(heapLimit)} · ` : ""}
                          {heapPct}%
                        </span>
                      </div>
                      <ProgressIndicator value={heapPct} />
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                      Data storage used: <strong className="cw-tabular">{formatBytes(data.database.sizeBytes)}</strong>
                    </div>
                  </div>
                </ChartContainer>

                <ChartContainer title="Quick Actions" subtitle="Jump to system tools">
                  <div className="cw-quick-actions">
                    <button type="button" className="cw-quick-action" onClick={() => void load(true)}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <RefreshCw size={14} /> Run Health Checks
                      </span>
                      <ChevronRight size={15} />
                    </button>
                    {canReadAudit && (
                      <button type="button" className="cw-quick-action" onClick={() => navigate("/audit-logs")}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <Activity size={14} /> View Activity History
                        </span>
                        <ChevronRight size={15} />
                      </button>
                    )}
                    <button type="button" className="cw-quick-action" onClick={() => setTab("tasks")}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <Clock size={14} /> Scheduled Tasks
                      </span>
                      <ChevronRight size={15} />
                    </button>
                    <button type="button" className="cw-quick-action" onClick={() => setTab("realtime")}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <Radio size={14} /> Live Activity
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </ChartContainer>
              </div>
            </>
          )}

          {tab === "services" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)" }}>
                {services.map((s) => (
                  <ServiceStatus key={s.name} name={s.name} state={s.state} latencyMs={s.latencyMs} detail={s.detail} />
                ))}
              </div>
              {data.emailService.error && <Alert tone="danger">Email service is currently unreachable.</Alert>}
              <div className="cw-grid-3">
                <section className="cw-card">
                  <h2 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>Data Store</h2>
                  <DataSummary
                    items={[
                      { label: "Status", value: <StatusBadge value={data.database.status} label={humanStateLabel(toHealthState(data.database.status))} /> },
                      { label: "Response Time", value: <span className="cw-tabular">{data.database.latencyMs !== undefined ? `${data.database.latencyMs} ms` : "—"}</span> },
                      { label: "Storage Used", value: <span className="cw-tabular">{formatBytes(data.database.sizeBytes)}</span> },
                      { label: "Active Connections", value: <span className="cw-tabular">{data.database.connections ?? "—"}</span> },
                      { label: "Data Tables", value: <span className="cw-tabular">{data.database.tableCount ?? "—"}</span> },
                    ]}
                  />
                </section>
                <section className="cw-card">
                  <h2 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>Cache Services</h2>
                  <DataSummary
                    items={
                      (() => {
                        const lat = data.redis.latencies;
                        const renderBadge = (raw: string | undefined, ms: number | null | undefined) => (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                            <StatusBadge value={raw || "unknown"} label={humanStateLabel(toHealthState(raw))} />
                            {ms !== null && ms !== undefined && (
                              <span className="cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                                {ms} ms
                              </span>
                            )}
                          </span>
                        );
                        const rows: Array<{ label: string; value: React.ReactNode }> = [];
                        if (data.redis.shared?.securitySharesCore) {
                          rows.push({ label: "Live & Security Cache", value: renderBadge(data.redis.core, lat?.core) });
                        } else {
                          rows.push({ label: "Live Cache", value: renderBadge(data.redis.core, lat?.core) });
                          rows.push({ label: "Security Cache", value: renderBadge(data.redis.security, lat?.security) });
                        }
                        if (data.redis.shared?.metricsSharesEdge) {
                          rows.push({ label: "Edge & Metrics Cache", value: renderBadge(data.redis.edge, lat?.edge) });
                        } else {
                          rows.push({ label: "Edge Cache", value: renderBadge(data.redis.edge, lat?.edge) });
                          rows.push({ label: "Metrics Cache", value: renderBadge(data.redis.metrics, lat?.metrics) });
                        }
                        return rows;
                      })()
                    }
                  />
                </section>
                <section className="cw-card">
                  <h2 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>App Server</h2>
                  <DataSummary
                    items={[
                      { label: "Status", value: <StatusBadge value={data.api.status} label="Operational" /> },
                      { label: "Uptime", value: <span className="cw-tabular">{formatUptime(data.api.uptimeSeconds)}</span> },
                      { label: "Total Memory", value: <span className="cw-tabular">{formatBytes(data.memory.rss)}</span> },
                      { label: "Active Memory", value: <span className="cw-tabular">{formatBytes(data.memory.heapUsed)}</span> },
                    ]}
                  />
                </section>
              </div>
            </div>
          )}

          {tab === "performance" && (
            <div className="cw-grid-2-1">
              <ChartContainer title="Hourly Requests (24h)" subtitle="Hourly traffic over the last 24 hours">
                <MiniLineArea labels={labels} values={reqValues} colorVar="var(--brand-primary)" unit="requests" />
              </ChartContainer>
              <ChartContainer title="Response Time (24h)" subtitle="Typical high-end latency per hour">
                <MiniLineArea labels={labels} values={latValues} colorVar="var(--viz-teal)" unit="response times" />
              </ChartContainer>
              <ChartContainer title="Resource Summary">
                <DataSummary
                  items={[
                    { label: "Processor Cores", value: <span className="cw-tabular">{data.system?.cpuCount ?? "—"}</span> },
                    { label: "1-Min Load Average", value: <span className="cw-tabular">{data.system?.loadAvg1m ?? "—"}</span> },
                    { label: "5-Min Load Average", value: <span className="cw-tabular">{data.system?.loadAvg5m ?? "—"}</span> },
                    { label: "Free Server Memory", value: <span className="cw-tabular">{data.system ? formatBytes(data.system.freeMemBytes) : "—"}</span> },
                  ]}
                />
              </ChartContainer>
            </div>
          )}

          {tab === "realtime" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)" }}>
              <MetricCard label="Live Rooms" value={data.realtime?.liveRooms ?? data.roomsInMemory} meta="Active in memory" />
              <MetricCard label="Live Participants" value={data.realtime?.liveParticipants ?? 0} meta="Connected viewers" />
              <MetricCard label="Active Screen Shares" value={data.realtime?.screenShares ?? 0} meta="Broadcasting right now" />
              <MetricCard label="Open Sessions" value={data.realtime?.activeSessions ?? 0} meta="Signed-in accounts" />
              <MetricCard label="Active Users (24h)" value={data.realtime?.activeUsers24h ?? 0} meta="Seen within last day" />
            </div>
          )}

          {tab === "tasks" && (
            <DataTable
              ariaLabel="Scheduled tasks"
              columns={CRON_COLUMNS}
              rows={data.database.cronJobs ?? []}
              rowKey={(j) => String(j.jobid)}
              empty={<EmptyState icon={<Clock size={20} />} title="No scheduled tasks visible" description="Automatic background tasks will appear here when available." />}
            />
          )}

          {tab === "events" && (
            <DataTable
              ariaLabel="Recent system events"
              columns={EVENT_COLUMNS}
              rows={data.recentEvents ?? []}
              rowKey={(e) => `${e.source}-${e.id}`}
              empty={<EmptyState icon={<Activity size={20} />} title="No recent events" description="Operations and room lifecycle events will appear here." />}
            />
          )}
        </div>
      )}
    </div>
  );
};
