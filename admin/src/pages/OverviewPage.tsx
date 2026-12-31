import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { StatusBadge } from "../components/Ui";
import type { OverviewData } from "../types";

export const OverviewPage: React.FC = () => {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<OverviewData>("/api/admin/overview");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview");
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
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">
            Live platform metrics{data ? ` · Updated ${formatDate(data.generatedAt)}` : ""}
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} />
          Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {loading && !data && <div className="card empty-state">Loading platform overview...</div>}

      {data && (
        <>
          <div className="grid grid-4" style={{ marginBottom: 16 }}>
            <div className="card">
              <div className="stat-value">{data.users.total}</div>
              <div className="stat-label">Registered Users</div>
              <div className="stat-meta">
                {data.users.verified} verified · {data.users.unverified} unverified · {data.users.disabled_rooms} restricted
              </div>
            </div>
            <div className="card">
              <div className="stat-value">{data.rooms.active}</div>
              <div className="stat-label">Active Rooms</div>
              <div className="stat-meta">
                {data.rooms.total} total · {data.rooms.permanent} permanent · {data.rooms.liveParticipants} live participants
              </div>
            </div>
            <div className="card">
              <div className="stat-value">{data.moderation.reports.pending}</div>
              <div className="stat-label">Pending Abuse Reports</div>
              <div className="stat-meta">
                {data.moderation.reports.investigating} investigating · {data.moderation.feedback.new_count} new feedback
              </div>
            </div>
            <div className="card">
              <div className="stat-value">{data.emails.failed}</div>
              <div className="stat-label">Failed Emails</div>
              <div className="stat-meta">
                {data.emails.pending} pending · {data.emails.sent} sent · {data.emails.suppressions} suppressed
              </div>
            </div>
          </div>

          <div className="grid grid-2">
            <div className="card">
              <h2 className="card-title">Service Health Snapshot</h2>
              <table>
                <tbody>
                  <tr>
                    <td>PostgreSQL</td>
                    <td><StatusBadge value={data.services.database} /></td>
                  </tr>
                  <tr>
                    <td>Redis Core</td>
                    <td><StatusBadge value={data.services.redisCore} /></td>
                  </tr>
                  <tr>
                    <td>Redis Edge</td>
                    <td><StatusBadge value={data.services.redisEdge} /></td>
                  </tr>
                  <tr>
                    <td>Redis Metrics</td>
                    <td><StatusBadge value={data.services.redisMetrics} /></td>
                  </tr>
                  <tr>
                    <td>Email Service</td>
                    <td><StatusBadge value={data.services.emailServiceConfigured ? "healthy" : "unconfigured"} /></td>
                  </tr>
                  <tr>
                    <td>WebRTC Media</td>
                    <td><StatusBadge value={data.services.turnMode} /></td>
                  </tr>
                  <tr>
                    <td>Active Announcements</td>
                    <td className="mono">{data.announcements.active} / {data.announcements.total}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="card">
              <h2 className="card-title">Recent Administrative Activity</h2>
              {data.recentAudit.length === 0 ? (
                <div className="empty-state">No administrative actions recorded yet.</div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Actor</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentAudit.map((row) => (
                      <tr key={row.id}>
                        <td className="mono">{row.action}</td>
                        <td>{row.actor_label}</td>
                        <td style={{ color: "var(--text-muted)", fontSize: 12 }}>{formatDate(row.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
