import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  Lock,
  Mail,
  MoreHorizontal,
  RefreshCw,
  Shield,
  Tv,
  UserCheck,
  Users,
} from "lucide-react";
import { adminFetch } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useCountUp, useStaggerChildren } from "../theme/motion";
import { Button, IconButton } from "../components/ui/index";
import { EmptyState, KpiTrend, RelativeTime, StatusBadge, type KpiTrendProps } from "../components/data-display";
import { ErrorState, Skeleton } from "../components/feedback";
import type { AdminRoomRow, OverviewData, PaginatedResponse } from "../types";

function mapServicePill(raw: string | boolean): { tone: "healthy" | "degraded" | "down"; label: string } {
  if (raw === true || raw === "healthy" || raw === "ready" || raw === "connected" || raw === "relay") {
    return { tone: "healthy", label: "Operational" };
  }
  if (raw === "stun_only") {
    return { tone: "degraded", label: "Direct Only" };
  }
  if (raw === "degraded") {
    return { tone: "degraded", label: "Limited" };
  }
  if (raw === "unconfigured") {
    return { tone: "degraded", label: "Not Set" };
  }
  return { tone: "down", label: "Unavailable" };
}

function formatActivityLabel(raw: string): string {
  return raw
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatActorLabel(raw: string): string {
  if (raw.startsWith("bootstrap:")) return "Initial Setup";
  return raw;
}

const OverviewKpi: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: number;
  meta: string;
  trend?: KpiTrendProps;
}> = ({ icon, label, value, meta, trend }) => {
  const animated = useCountUp(value);
  return (
    <div className="cw-dash-kpi">
      <span className="cw-dash-kpi-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="cw-dash-kpi-body">
        <div className="cw-dash-kpi-label">{label}</div>
        <div className="cw-dash-kpi-value cw-tabular">{animated}</div>
        <div className="cw-dash-kpi-meta">{meta}</div>
      </div>
      {trend && <KpiTrend {...trend} />}
    </div>
  );
};

const SummaryTile: React.FC<{ icon: React.ReactNode; label: string; value: number }> = ({
  icon,
  label,
  value,
}) => {
  const animated = useCountUp(value);
  return (
    <div className="cw-dash-summary-tile">
      <span className="cw-dash-kpi-icon" aria-hidden="true" style={{ width: 38, height: 38 }}>
        {icon}
      </span>
      <div>
        <div className="cw-dash-kpi-label">{label}</div>
        <div className="cw-dash-summary-val cw-tabular">{animated}</div>
      </div>
    </div>
  );
};

export const OverviewPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const kpiGridRef = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<OverviewData | null>(null);
  const [activeRooms, setActiveRooms] = useState<AdminRoomRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useStaggerChildren(kpiGridRef, ":scope > *", { y: 8, duration: 0.25, stagger: 0.04, key: data?.generatedAt });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overview, roomsRes] = await Promise.all([
        adminFetch<OverviewData>("/api/admin/overview"),
        hasPermission("rooms:read")
          ? adminFetch<PaginatedResponse<AdminRoomRow>>("/api/admin/rooms?status=active&limit=5").catch(() => null)
          : Promise.resolve(null),
      ]);
      setData(overview);
      setActiveRooms(roomsRes?.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load platform overview");
    } finally {
      setLoading(false);
    }
  }, [hasPermission]);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["overview", "users", "rooms", "moderation", "emails", "audit", "system"], () => {
    void load();
  });

  const todayLabel = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  const snapshotBars = data
    ? [
        { label: "Verified", value: data.users.verified },
        { label: "Unverified", value: data.users.unverified },
        { label: "Active", value: data.rooms.active },
        { label: "Permanent", value: data.rooms.permanent },
        { label: "Sent", value: data.emails.sent },
        { label: "Failed", value: data.emails.failed },
      ]
    : [];
  const maxBar = Math.max(1, ...snapshotBars.map((b) => b.value));

  const services = data
    ? [
        { name: "Database", ...mapServicePill(data.services.database) },
        ...(data.services.redisShared?.securitySharesCore
          ? [{ name: "Live & Security Cache", ...mapServicePill(data.services.redisCore) }]
          : [
              { name: "Live Cache", ...mapServicePill(data.services.redisCore) },
              { name: "Security Cache", ...mapServicePill(data.services.redisSecurity ?? "unconfigured") },
            ]),
        ...(data.services.redisShared?.metricsSharesEdge
          ? [{ name: "Edge & Metrics Cache", ...mapServicePill(data.services.redisEdge) }]
          : [
              { name: "Edge Cache", ...mapServicePill(data.services.redisEdge) },
              { name: "Metrics Cache", ...mapServicePill(data.services.redisMetrics) },
            ]),
        { name: "Email Service", ...mapServicePill(data.services.emailServiceConfigured) },
        { name: "Video & Audio", ...mapServicePill(data.services.turnMode) },
      ]
    : [];

  return (
    <div className="cw-dash">
      {/* Header */}
      <div className="cw-dash-header">
        <div>
          <h1 className="cw-dash-title">Home</h1>
          <p className="cw-dash-subtitle">
            Platform summary, active rooms, system health, and recent activity.
          </p>
        </div>
        <div className="cw-dash-header-right">
          <span className="cw-dash-date-pill">
            <Calendar size={14} aria-hidden="true" />
            <span>{todayLabel}</span>
          </span>
          <Button size="sm" leftIcon={<RefreshCw size={14} />} loading={loading} onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {loading && !data && (
        <>
          <div className="cw-dash-kpi-grid" role="status" aria-label="Loading dashboard">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="cw-dash-kpi">
                <Skeleton height={44} width={44} radius="var(--radius-lg)" />
                <div className="cw-dash-kpi-body" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                  <Skeleton height={12} width="55%" />
                  <Skeleton height={24} width="40%" />
                  <Skeleton height={11} width="70%" />
                </div>
              </div>
            ))}
          </div>
          <div className="cw-dash-mid-v2">
            <div className="cw-card cw-dash-panel">
              <Skeleton height={20} width={150} />
              <Skeleton height={34} />
              <Skeleton height={34} />
              <Skeleton height={34} />
              <Skeleton height={34} />
            </div>
            <div className="cw-card cw-dash-panel">
              <Skeleton height={20} width={130} />
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} height={24} />
              ))}
            </div>
            <div className="cw-card cw-dash-panel">
              <Skeleton height={20} width={120} />
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} height={18} />
              ))}
            </div>
          </div>
          <div className="cw-dash-bot-grid">
            <div className="cw-card cw-dash-panel">
              <Skeleton height={20} width={180} />
              <Skeleton height={42} />
              <Skeleton height={42} />
              <Skeleton height={42} />
            </div>
            <div className="cw-card cw-dash-panel">
              <Skeleton height={20} width={150} />
              <div className="cw-dash-summary-grid">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} height={58} radius="var(--radius-lg)" />
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {data && (
        <>
          {/* Top 4 Real KPI Cards */}
          <div ref={kpiGridRef} className="cw-dash-kpi-grid">
            <OverviewKpi
              icon={<Users size={20} />}
              label="Total Users"
              value={data.users.total}
              meta={`${data.users.verified} verified · ${data.users.unverified} unverified`}
              trend={{
                pct: data.trends?.users.changePct,
                label: "vs. last 7 days",
                fallbackText: data.trends?.users.current ? `+${data.trends.users.current} new` : "—",
              }}
            />
            <OverviewKpi
              icon={<Tv size={20} />}
              label="Active Rooms"
              value={data.rooms.active}
              meta={`${data.rooms.liveParticipants} live watching`}
              trend={{
                pct: data.trends?.rooms.changePct,
                label: "vs. last 7 days",
                fallbackText: data.trends?.rooms.current ? `+${data.trends.rooms.current} new` : "—",
              }}
            />
            <OverviewKpi
              icon={<AlertTriangle size={20} />}
              label="Pending Reports"
              value={data.moderation.reports.pending}
              meta={`${data.moderation.reports.investigating} investigating · ${data.moderation.feedback.new_count} feedback`}
              trend={{
                pct: data.trends?.reports.changePct,
                label: "vs. last 7 days",
                invert: true,
                fallbackText: data.trends?.reports.current ? `+${data.trends.reports.current} new` : "—",
              }}
            />
            <OverviewKpi
              icon={<Mail size={20} />}
              label="Failed Emails"
              value={data.emails.failed}
              meta={`${data.emails.sent} sent · ${data.emails.suppressions} suppressed`}
              trend={{
                pct: data.trends?.emailsFailed.changePct,
                label: "vs. last 7 days",
                invert: true,
                fallbackText: data.trends?.emailsFailed.current ? `+${data.trends.emailsFailed.current} new` : "—",
              }}
            />
          </div>

          {/* Middle 3-column row: Active Rooms Table / Service Health / Live Snapshot */}
          <div className="cw-dash-mid-v2">
            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">
                  <Tv size={16} style={{ color: "var(--brand-primary)" }} aria-hidden="true" />
                  Active Rooms ({data.rooms.active})
                </h2>
                {hasPermission("rooms:read") && (
                  <button type="button" className="cw-link-btn cw-dash-view-all" onClick={() => navigate("/rooms")}>
                    View All <ArrowRight size={13} />
                  </button>
                )}
              </div>

              {activeRooms.length === 0 ? (
                <EmptyState
                  title="No active watch rooms"
                  description="Active rooms appear here in real time as hosts start sessions."
                />
              ) : (
                <div className="cw-table-scroll" tabIndex={0} role="region" aria-label="Active rooms">
                  <table className="cw-table">
                    <thead>
                      <tr>
                        <th>Room</th>
                        <th>Host</th>
                        <th>Watching</th>
                        <th>Policy</th>
                        <th>Started</th>
                        <th style={{ textAlign: "right" }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRooms.map((room) => (
                        <tr key={room.roomId}>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <img
                                src="/brand/cowatch-admin-mark.webp"
                                alt=""
                                width={28}
                                height={28}
                                style={{ borderRadius: 6, objectFit: "contain", background: "var(--bg-elevated)", padding: 2, flexShrink: 0 }}
                              />
                              <span style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", whiteSpace: "nowrap" }}>
                                {room.roomTitle || room.joining_id || room.roomId.slice(0, 8)}
                              </span>
                              {room.access_policy !== "open" && (
                                <Lock size={12} style={{ color: "var(--text-muted)" }} aria-label="Private room" />
                              )}
                            </div>
                          </td>
                          <td style={{ color: "var(--text-secondary)" }}>
                            {room.owner_display_name || room.owner_username || room.owner_id.slice(0, 8)}
                          </td>
                          <td className="cw-tabular">
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              <Users size={13} aria-hidden="true" />
                              {room.liveParticipants}
                            </span>
                          </td>
                          <td>
                            <StatusBadge value={room.isPermanent ? "permanent" : room.access_policy} />
                          </td>
                          <td style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)", whiteSpace: "nowrap" }}>
                            <RelativeTime value={room.creationTime} />
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <IconButton
                              size="sm"
                              label="Open rooms"
                              onClick={() => navigate("/rooms")}
                            >
                              <MoreHorizontal size={15} />
                            </IconButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">
                  <Activity size={16} style={{ color: "var(--brand-primary)" }} aria-hidden="true" />
                  Service Health
                </h2>
              </div>
              <div className="cw-dash-health-list">
                {services.map((svc) => (
                  <div key={svc.name} className="cw-dash-health-row">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <span className={`cw-health-dot cw-health-${svc.tone}`} aria-hidden="true" />
                      <span>{svc.name}</span>
                    </span>
                    <StatusBadge
                      value={svc.tone === "healthy" ? "healthy" : svc.tone === "degraded" ? "degraded" : "down"}
                      label={svc.label}
                    />
                  </div>
                ))}
              </div>
            </section>

            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">Live Counts</h2>
                <span className="cw-env-pill">Snapshot</span>
              </div>
              <div className="cw-dash-bars">
                {snapshotBars.map((bar) => (
                  <div key={bar.label} className="cw-dash-bar-row" style={{ gridTemplateColumns: "82px 1fr 34px" }}>
                    <span className="cw-dash-bar-label">{bar.label}</span>
                    <div className="cw-dash-bar-track">
                      <div
                        className="cw-dash-bar-fill"
                        style={{ width: `${Math.max(bar.value > 0 ? 5 : 0, (bar.value / maxBar) * 100)}%` }}
                      />
                    </div>
                    <span className="cw-dash-bar-val cw-tabular">{bar.value}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Bottom 2-column row: Recent Platform Activity / Platform Summary */}
          <div className="cw-dash-bot-grid">
            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">Recent Platform Activity</h2>
                {hasPermission("audit:read") && (
                  <button type="button" className="cw-link-btn cw-dash-view-all" onClick={() => navigate("/audit-logs")}>
                    View All <ArrowRight size={13} />
                  </button>
                )}
              </div>
              {data.recentAudit.length === 0 ? (
                <EmptyState title="No administrative actions yet" />
              ) : (
                <div className="cw-dash-activity-list">
                  {data.recentAudit.map((row) => (
                    <div key={row.id} className="cw-dash-activity-row">
                      <span className="cw-dash-activity-icon" aria-hidden="true">
                        <Shield size={15} />
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ color: "var(--text-heading)", fontWeight: "var(--weight-semibold)" }}>
                          {formatActivityLabel(row.action)}
                        </div>
                        <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                          {formatActorLabel(row.actor_label)}
                        </div>
                      </div>
                      <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                        <RelativeTime value={row.created_at} />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">Platform Summary</h2>
                <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Current live totals</span>
              </div>
              <div className="cw-dash-summary-grid">
                <SummaryTile icon={<UserCheck size={18} />} label="Verified Users" value={data.users.verified} />
                <SummaryTile icon={<Tv size={18} />} label="Total Rooms" value={data.rooms.total} />
                <SummaryTile icon={<Mail size={18} />} label="Emails Sent" value={data.emails.sent} />
                <SummaryTile icon={<Activity size={18} />} label="Announcements" value={data.announcements.active} />
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
};
