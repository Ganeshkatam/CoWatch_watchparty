import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  Mail,
  Radio,
  RefreshCw,
  Settings,
  ShieldAlert,
  Tv,
  Users,
  Zap,
} from "lucide-react";
import { adminFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useCountUp, useStaggerChildren } from "../theme/motion";
import { Button } from "../components/ui/index";
import { EmptyState, RelativeTime } from "../components/data-display";
import { ErrorState, Skeleton } from "../components/feedback";
import { HealthIndicator, type HealthState } from "../components/operational";
import type { AdminRoomRow, OverviewData, PaginatedResponse } from "../types";

function mapServiceHealth(raw: string | boolean): { state: HealthState; label: string } {
  if (raw === true || raw === "healthy" || raw === "ready" || raw === "connected") {
    return { state: "healthy", label: "Operational" };
  }
  if (raw === "stun_only" || raw === "degraded" || raw === "unconfigured") {
    return { state: "degraded", label: String(raw).replace(/_/g, " ") };
  }
  if (raw === false || raw === "down" || raw === "unreachable" || raw === "disconnected") {
    return { state: "down", label: "Degraded" };
  }
  return { state: "unknown", label: String(raw || "unknown") };
}

const OverviewKpi: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: number;
  meta: string;
}> = ({ icon, label, value, meta }) => {
  const animated = useCountUp(value);
  return (
    <div className="cw-dash-kpi">
      <span className="cw-dash-kpi-icon" aria-hidden="true">
        {icon}
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="cw-dash-kpi-label">{label}</div>
        <div className="cw-dash-kpi-value cw-tabular">{animated}</div>
        <div className="cw-dash-kpi-meta">{meta}</div>
      </div>
    </div>
  );
};

export const OverviewPage: React.FC = () => {
  const { principal, hasPermission } = useAuth();
  const navigate = useNavigate();
  const kpiGridRef = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<OverviewData | null>(null);
  const [liveRooms, setLiveRooms] = useState<AdminRoomRow[]>([]);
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
          ? adminFetch<PaginatedResponse<AdminRoomRow>>("/api/admin/rooms?status=active&limit=4").catch(() => null)
          : Promise.resolve(null),
      ]);
      setData(overview);
      setLiveRooms(roomsRes?.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load platform overview");
    } finally {
      setLoading(false);
    }
  }, [hasPermission]);

  useEffect(() => {
    void load();
  }, [load]);

  const greetingName = principal?.displayName || principal?.email?.split("@")[0] || "Admin";
  const todayLabel = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

  // Real snapshot bars (no fabricated 7-day time-series)
  const snapshotBars = data
    ? [
        { label: "Verified Users", value: data.users.verified },
        { label: "Unverified", value: data.users.unverified },
        { label: "Active Rooms", value: data.rooms.active },
        { label: "Permanent", value: data.rooms.permanent },
        { label: "Sent Emails", value: data.emails.sent },
        { label: "Failed Emails", value: data.emails.failed },
      ]
    : [];
  const maxBar = Math.max(1, ...snapshotBars.map((b) => b.value));

  const services = data
    ? [
        { name: "PostgreSQL", ...mapServiceHealth(data.services.database) },
        { name: "Redis Core", ...mapServiceHealth(data.services.redisCore) },
        { name: "Redis Edge", ...mapServiceHealth(data.services.redisEdge) },
        { name: "Email Service", ...mapServiceHealth(data.services.emailServiceConfigured) },
        { name: "WebRTC Media", ...mapServiceHealth(data.services.turnMode) },
      ]
    : [];

  return (
    <div className="cw-dash">
      {/* Greeting row */}
      <div className="cw-dash-header">
        <div>
          <h1 className="cw-dash-title">Welcome back, {greetingName}</h1>
          <p className="cw-dash-subtitle">Here&apos;s what&apos;s happening on CoWatch right now.</p>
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
        <div className="cw-dash-kpi-grid">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="cw-card">
              <Skeleton height={56} />
            </div>
          ))}
        </div>
      )}

      {data && (
        <>
          {/* 4 Live KPI Cards */}
          <div ref={kpiGridRef} className="cw-dash-kpi-grid">
            <OverviewKpi
              icon={<Users size={20} />}
              label="Total Users"
              value={data.users.total}
              meta={`${data.users.verified} verified · ${data.users.unverified} unverified`}
            />
            <OverviewKpi
              icon={<Tv size={20} />}
              label="Active Rooms"
              value={data.rooms.active}
              meta={`${data.rooms.liveParticipants} watching live · ${data.rooms.permanent} permanent`}
            />
            <OverviewKpi
              icon={<AlertTriangle size={20} />}
              label="Pending Reports"
              value={data.moderation.reports.pending}
              meta={`${data.moderation.reports.investigating} investigating · ${data.moderation.feedback.new_count} new feedback`}
            />
            <OverviewKpi
              icon={<Mail size={20} />}
              label="Failed Emails"
              value={data.emails.failed}
              meta={`${data.emails.sent} sent · ${data.emails.suppressions} suppressed`}
            />
          </div>

          {/* Middle 3-column row: Live Rooms / Quick Actions / System Health */}
          <div className="cw-dash-mid-grid">
            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">
                  <Radio size={16} style={{ color: "var(--brand-primary)" }} aria-hidden="true" />
                  Live Rooms
                </h2>
                {hasPermission("rooms:read") && (
                  <button type="button" className="cw-link-btn cw-dash-view-all" onClick={() => navigate("/rooms")}>
                    View All <ArrowRight size={13} />
                  </button>
                )}
              </div>

              {liveRooms.length === 0 ? (
                <EmptyState
                  title="No active watch rooms"
                  description="Active rooms appear here in real time as hosts start sessions."
                />
              ) : (
                <div className="cw-dash-room-list">
                  {liveRooms.map((room) => (
                    <div key={room.roomId} className="cw-dash-room-row">
                      <img
                        src="/brand/cowatch-admin-mark.webp"
                        alt=""
                        className="cw-dash-room-thumb"
                        style={{ objectFit: "contain", padding: 4 }}
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="cw-dash-room-title">{room.roomTitle || room.joining_id || room.roomId}</div>
                        <div className="cw-dash-room-meta cw-tabular">
                          <Users size={12} aria-hidden="true" /> {room.liveParticipants ?? 0} watching
                        </div>
                      </div>
                      <span className="cw-live-pill">
                        <span className="cw-live-dot" aria-hidden="true" /> Live
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">
                  <Zap size={16} style={{ color: "var(--brand-primary)" }} aria-hidden="true" />
                  Quick Actions
                </h2>
              </div>
              <div className="cw-dash-actions-grid">
                {hasPermission("rooms:read") && (
                  <button type="button" className="cw-dash-action-tile is-primary" onClick={() => navigate("/rooms")}>
                    <Tv size={20} />
                    <span>Manage Rooms</span>
                  </button>
                )}
                {hasPermission("users:read") && (
                  <button type="button" className="cw-dash-action-tile" onClick={() => navigate("/users")}>
                    <Users size={20} />
                    <span>Review Users</span>
                  </button>
                )}
                {hasPermission("moderation:read") && (
                  <button type="button" className="cw-dash-action-tile" onClick={() => navigate("/moderation")}>
                    <ShieldAlert size={20} />
                    <span>Moderation</span>
                  </button>
                )}
                <button type="button" className="cw-dash-action-tile" onClick={() => navigate("/account")}>
                  <Settings size={20} />
                  <span>Account Settings</span>
                </button>
              </div>
            </section>

            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">
                  <Activity size={16} style={{ color: "var(--brand-primary)" }} aria-hidden="true" />
                  System Health
                </h2>
              </div>
              <div className="cw-dash-health-list">
                {services.map((svc) => (
                  <div key={svc.name} className="cw-dash-health-row">
                    <span>{svc.name}</span>
                    <HealthIndicator state={svc.state} label={svc.label} />
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Bottom 2-column row: Recent Activity / Live Snapshot Chart */}
          <div className="cw-dash-bot-grid">
            <section className="cw-card cw-dash-panel">
              <div className="cw-dash-panel-head">
                <h2 className="cw-dash-panel-title">Recent Activity</h2>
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
                        <Activity size={15} />
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="cw-mono" style={{ color: "var(--text-heading)", fontWeight: "var(--weight-semibold)" }}>
                          {row.action}
                        </div>
                        <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                          {row.actor_label}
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
                <h2 className="cw-dash-panel-title">Platform Snapshot</h2>
                <span className="cw-env-pill">Live counts</span>
              </div>
              <div className="cw-dash-bars">
                {snapshotBars.map((bar) => (
                  <div key={bar.label} className="cw-dash-bar-row">
                    <span className="cw-dash-bar-label">{bar.label}</span>
                    <div className="cw-dash-bar-track">
                      <div
                        className="cw-dash-bar-fill"
                        style={{ width: `${Math.max(bar.value > 0 ? 4 : 0, (bar.value / maxBar) * 100)}%` }}
                      />
                    </div>
                    <span className="cw-dash-bar-val cw-tabular">{bar.value}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
};
