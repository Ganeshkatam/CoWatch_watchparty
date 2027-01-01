import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatBytes, formatDate } from "../lib/api";
import { useStaggerChildren } from "../theme/motion";
import { Button } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { DataSummary, DataTable, StatusBadge, type ColumnDef } from "../components/data-display";
import { Alert, ErrorState, Skeleton, useToast } from "../components/feedback";
import { ServiceStatus, type HealthState } from "../components/operational";
import type { SystemHealthData } from "../types";

type CronJobRow = NonNullable<SystemHealthData["database"]["cronJobs"]>[number];

function toHealthState(raw: string | null | undefined): HealthState {
  const v = (raw || "").toLowerCase();
  if (["ok", "healthy", "up", "configured", "ready", "connected", "online", "active"].includes(v)) return "healthy";
  if (["degraded", "stun_only", "stun-only", "warn", "warning", "partial"].includes(v)) return "degraded";
  if (["down", "error", "unhealthy", "failed", "disconnected", "offline"].includes(v)) return "down";
  return "unknown";
}

const CRON_COLUMNS: ColumnDef<CronJobRow>[] = [
  { key: "id", header: "ID", render: (j) => <span className="cw-mono cw-tabular">{j.jobid}</span> },
  { key: "name", header: "Job Name", render: (j) => <span className="cw-mono">{j.jobname}</span> },
  { key: "schedule", header: "Schedule", render: (j) => <span className="cw-mono">{j.schedule}</span> },
  { key: "status", header: "Status", render: (j) => <StatusBadge value={j.active ? "active" : "inactive"} /> },
];

export const SystemPage: React.FC = () => {
  const toast = useToast();
  const [data, setData] = useState<SystemHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.05 });

  const load = useCallback(async (manual = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<SystemHealthData>("/api/admin/system/health");
      setData(res);
      if (manual) toast.info("System health checks updated.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load system health";
      setError(msg);
      if (manual) toast.error(msg, { title: "Health check failed" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="System Operations"
        subtitle={`Live API, PostgreSQL, Redis, email service, TURN, and cron status${data ? ` · Checked ${formatDate(data.checkedAt)}` : ""}`}
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "System" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load(true)} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {loading && !data && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "var(--space-4)" }}>
          <Skeleton height={160} />
          <Skeleton height={160} />
          <Skeleton height={140} />
          <Skeleton height={140} />
        </div>
      )}

      {data && (
        <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)" }}>
            <ServiceStatus name="API Runtime" state={toHealthState(data.api.status)} detail={`Node ${data.api.nodeVersion}`} />
            <ServiceStatus
              name="PostgreSQL"
              state={toHealthState(data.database.status)}
              latencyMs={data.database.latencyMs ?? null}
              detail={data.database.connections !== undefined ? `${data.database.connections} connections` : undefined}
            />
            <ServiceStatus name="Redis Core" state={toHealthState(data.redis.core)} detail={`Edge: ${data.redis.edge} · Metrics: ${data.redis.metrics}`} />
            <ServiceStatus
              name="Email Service"
              state={toHealthState(data.emailService.status)}
              latencyMs={data.emailService.latencyMs ?? null}
              detail={data.emailService.httpStatus !== undefined ? `HTTP ${data.emailService.httpStatus}` : undefined}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "var(--space-4)" }}>
            <section className="cw-card">
              <h2 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
                API & Runtime
              </h2>
              <DataSummary
                items={[
                  { label: "Status", value: <StatusBadge value={data.api.status} /> },
                  { label: "Node.js", value: <span className="cw-mono">{data.api.nodeVersion}</span> },
                  { label: "Uptime", value: <span className="cw-mono cw-tabular">{data.api.uptimeSeconds}s</span> },
                  {
                    label: "RSS / Heap Used",
                    value: (
                      <span className="cw-mono cw-tabular">
                        {formatBytes(data.memory.rss)} / {formatBytes(data.memory.heapUsed)}
                      </span>
                    ),
                  },
                  { label: "Rooms in Memory", value: <span className="cw-mono cw-tabular">{data.roomsInMemory}</span> },
                  { label: "WebRTC Mode", value: <StatusBadge value={data.turn.status} /> },
                ]}
              />
            </section>

            <section className="cw-card">
              <h2 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
                PostgreSQL
              </h2>
              <DataSummary
                items={[
                  { label: "Status", value: <StatusBadge value={data.database.status} /> },
                  { label: "Version", value: <span className="cw-mono">{data.database.version || "—"}</span> },
                  {
                    label: "Latency",
                    value: <span className="cw-mono cw-tabular">{data.database.latencyMs !== undefined ? `${data.database.latencyMs} ms` : "—"}</span>,
                  },
                  { label: "Database Size", value: <span className="cw-mono cw-tabular">{formatBytes(data.database.sizeBytes)}</span> },
                  { label: "Connections", value: <span className="cw-mono cw-tabular">{data.database.connections ?? "—"}</span> },
                ]}
              />
            </section>

            <section className="cw-card">
              <h2 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
                Redis Instances
              </h2>
              <DataSummary
                items={[
                  { label: "Redis Core", value: <StatusBadge value={data.redis.core} /> },
                  { label: "Redis Edge", value: <StatusBadge value={data.redis.edge} /> },
                  { label: "Redis Metrics", value: <StatusBadge value={data.redis.metrics} /> },
                ]}
              />
            </section>

            <section className="cw-card" style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
              <h2 style={{ margin: 0, fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
                Email Service
              </h2>
              <DataSummary
                items={[
                  { label: "Status", value: <StatusBadge value={data.emailService.status} /> },
                  { label: "HTTP Status", value: <span className="cw-mono cw-tabular">{data.emailService.httpStatus ?? "—"}</span> },
                  {
                    label: "Latency",
                    value: <span className="cw-mono cw-tabular">{data.emailService.latencyMs !== undefined ? `${data.emailService.latencyMs} ms` : "—"}</span>,
                  },
                ]}
              />
              {data.emailService.error && <Alert tone="danger">{data.emailService.error}</Alert>}
            </section>
          </div>

          {data.database.cronJobs && data.database.cronJobs.length > 0 && (
            <section className="cw-card" style={{ padding: 0, overflow: "hidden" }}>
              <div style={{ padding: "var(--space-4) var(--space-5)", borderBottom: "1px solid var(--border)" }}>
                <h2 style={{ margin: 0, fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
                  Scheduled Jobs (pg_cron)
                </h2>
              </div>
              <DataTable
                ariaLabel="Scheduled pg_cron jobs"
                columns={CRON_COLUMNS}
                rows={data.database.cronJobs}
                rowKey={(j) => String(j.jobid)}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
};
