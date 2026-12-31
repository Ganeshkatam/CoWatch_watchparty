import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatBytes, formatDate } from "../lib/api";
import { StatusBadge } from "../components/Ui";
import type { SystemHealthData } from "../types";

export const SystemPage: React.FC = () => {
  const [data, setData] = useState<SystemHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<SystemHealthData>("/api/admin/system/health");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system health");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">System Operations</h1>
          <p className="page-subtitle">
            Live API, PostgreSQL, Redis, email service, TURN, and cron status
            {data ? ` · Checked ${formatDate(data.checkedAt)}` : ""}
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {loading && !data && <div className="card empty-state">Checking services...</div>}

      {data && (
        <div className="grid grid-2">
          <div className="card">
            <h2 className="card-title">API & Runtime</h2>
            <table>
              <tbody>
                <tr><td>Status</td><td><StatusBadge value={data.api.status} /></td></tr>
                <tr><td>Node.js</td><td className="mono">{data.api.nodeVersion}</td></tr>
                <tr><td>Uptime</td><td className="mono">{data.api.uptimeSeconds}s</td></tr>
                <tr><td>RSS / Heap Used</td><td className="mono">{formatBytes(data.memory.rss)} / {formatBytes(data.memory.heapUsed)}</td></tr>
                <tr><td>Rooms in Memory</td><td className="mono">{data.roomsInMemory}</td></tr>
                <tr><td>WebRTC Mode</td><td><StatusBadge value={data.turn.status} /></td></tr>
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2 className="card-title">PostgreSQL</h2>
            <table>
              <tbody>
                <tr><td>Status</td><td><StatusBadge value={data.database.status} /></td></tr>
                <tr><td>Version</td><td className="mono">{data.database.version || "—"}</td></tr>
                <tr><td>Latency</td><td className="mono">{data.database.latencyMs !== undefined ? `${data.database.latencyMs} ms` : "—"}</td></tr>
                <tr><td>Database Size</td><td className="mono">{formatBytes(data.database.sizeBytes)}</td></tr>
                <tr><td>Connections</td><td className="mono">{data.database.connections ?? "—"}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2 className="card-title">Redis Instances</h2>
            <table>
              <tbody>
                <tr><td>Redis Core</td><td><StatusBadge value={data.redis.core} /></td></tr>
                <tr><td>Redis Edge</td><td><StatusBadge value={data.redis.edge} /></td></tr>
                <tr><td>Redis Metrics</td><td><StatusBadge value={data.redis.metrics} /></td></tr>
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2 className="card-title">Email Service</h2>
            <table>
              <tbody>
                <tr><td>Status</td><td><StatusBadge value={data.emailService.status} /></td></tr>
                <tr><td>HTTP Status</td><td className="mono">{data.emailService.httpStatus ?? "—"}</td></tr>
                <tr><td>Latency</td><td className="mono">{data.emailService.latencyMs !== undefined ? `${data.emailService.latencyMs} ms` : "—"}</td></tr>
              </tbody>
            </table>
            {data.emailService.error && (
              <div className="alert alert-error" style={{ marginTop: 10, marginBottom: 0 }}>
                {data.emailService.error}
              </div>
            )}
          </div>

          {data.database.cronJobs && data.database.cronJobs.length > 0 && (
            <div className="card" style={{ gridColumn: "1 / -1" }}>
              <h2 className="card-title">Scheduled Jobs (pg_cron)</h2>
              <table>
                <thead>
                  <tr><th>ID</th><th>Job Name</th><th>Schedule</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {data.database.cronJobs.map((j) => (
                    <tr key={j.jobid}>
                      <td className="mono">{j.jobid}</td>
                      <td className="mono">{j.jobname}</td>
                      <td className="mono">{j.schedule}</td>
                      <td><StatusBadge value={j.active ? "active" : "inactive"} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
