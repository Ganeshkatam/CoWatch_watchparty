import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Calendar,
  CheckCircle2,
  Clock,
  LayoutGrid,
  List,
  Lock,
  MessageSquare,
  MessageSquareOff,
  MoreHorizontal,
  Play,
  Radio,
  RefreshCw,
  Shield,
  Users,
  X,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useCountUp, useOverlayAnimation, useStaggerChildren } from "../theme/motion";
import { Button, CopyButton, IconButton, Pagination, SegmentedControl, Tabs } from "../components/ui/index";
import { Avatar, computeSharePct, EmptyState, FilterDropdown, KpiTrend, RelativeTime, SearchInput, StatusBadge, type KpiTrendProps } from "../components/data-display";
import { ConfirmationDialog, ErrorState, ResponsiveDetailPanel, Skeleton, useToast } from "../components/feedback";
import type { AdminRoomRow, OverviewData, PaginatedResponse } from "../types";

interface RoomDetailPayload {
  room: AdminRoomRow & {
    roomDescription?: string | null;
    owner_email?: string | null;
    startedAt?: string | null;
    liveRoster?: Array<{ id: string; name: string }>;
  };
  admissions: Array<{
    id: string;
    user_id: string | null;
    username: string | null;
    display_name: string | null;
    admission_method: string;
    admitted_at: string;
    revoked_at: string | null;
    revoked_reason: string | null;
  }>;
  bans: Array<{
    id: string;
    user_id: string | null;
    client_identity: string;
    username: string | null;
    banned_by: string | null;
    reason: string | null;
    created_at: string;
  }>;
  lifecycleEvents: Array<{
    id: string;
    actor: string | null;
    event: string;
    previousStatus: string | null;
    newStatus: string | null;
    reason: string | null;
    timestamp: string;
  }>;
}

const RoomsKpi: React.FC<{ icon: React.ReactNode; label: string; value: number | string; trend?: KpiTrendProps }> = ({
  icon,
  label,
  value,
  trend,
}) => {
  const animated = useCountUp(value);
  return (
    <div className="cw-dash-kpi">
      <span className="cw-dash-kpi-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="cw-dash-kpi-body">
        <div className="cw-dash-kpi-label">{label}</div>
        <div className="cw-dash-kpi-value cw-tabular">{animated}</div>
      </div>
      {trend && <KpiTrend {...trend} />}
    </div>
  );
};

function roomStatusLabel(status: string): string {
  const s = status.toLowerCase();
  if (s === "active") return "Active";
  if (s === "scheduled") return "Scheduled";
  if (s === "inactive") return "Inactive";
  if (s === "ended") return "Ended";
  if (s === "expired") return "Expired";
  return status;
}

function isRoomPrivate(r: AdminRoomRow): boolean {
  return r.access_policy === "passcode" || r.participants_locked;
}

const VALID_ROOM_STATUSES = new Set(["active", "inactive", "scheduled", "ended", "expired"]);
const VALID_ROOM_POLICIES = new Set(["open", "passcode"]);
const VALID_ROOM_VIEWS = new Set<"list" | "grid">(["list", "grid"]);
const VALID_ROOM_TABS = new Set<"participants" | "settings" | "activity">(["participants", "settings", "activity"]);

function parsePositivePage(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export const RoomsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canModerate = hasPermission("rooms:moderate");
  const canReadOverview = hasPermission("overview:read");
  const navigate = useNavigate();
  const { roomId } = useParams<{ roomId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const kpiRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  const search = searchParams.get("q") ?? "";
  const rawStatus = searchParams.get("status") ?? "";
  const statusFilter = VALID_ROOM_STATUSES.has(rawStatus) ? rawStatus : "";
  const rawPolicy = searchParams.get("policy") ?? "";
  const policyFilter = VALID_ROOM_POLICIES.has(rawPolicy) ? rawPolicy : "";
  const rawView = searchParams.get("view");
  const viewMode: "list" | "grid" =
    rawView && VALID_ROOM_VIEWS.has(rawView as "list" | "grid") ? (rawView as "list" | "grid") : "list";
  const activePage = parsePositivePage(searchParams.get("page"));
  const rawTab = searchParams.get("tab");
  const detailTab: "participants" | "settings" | "activity" =
    rawTab && VALID_ROOM_TABS.has(rawTab as "participants" | "settings" | "activity")
      ? (rawTab as "participants" | "settings" | "activity")
      : "participants";

  const updateParams = useCallback(
    (mutate: (next: URLSearchParams) => void, replace = true) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          mutate(next);
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [items, setItems] = useState<AdminRoomRow[]>([]);
  const [pagination, setPagination] = useState({ page: activePage, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<AdminRoomRow | null>(null);
  const [detail, setDetail] = useState<RoomDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<"end" | "chat" | null>(null);
  const [busy, setBusy] = useState(false);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  const isDrawerOpen = Boolean(roomId || selected);
  useStaggerChildren(kpiRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: overview?.generatedAt });
  useOverlayAnimation(detailRef, isDrawerOpen, "drawer");

  const load = useCallback(async (page: number) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: "20" });
    if (statusFilter) params.set("status", statusFilter);
    if (search.trim()) params.set("q", search.trim());
    try {
      const [roomsRes, ovRes] = await Promise.all([
        adminFetch<PaginatedResponse<AdminRoomRow>>(`/api/admin/rooms?${params}`),
        canReadOverview ? adminFetch<OverviewData>("/api/admin/overview").catch(() => null) : Promise.resolve(null),
      ]);
      setItems(roomsRes.items);
      setPagination(roomsRes.pagination);
      if (ovRes) setOverview(ovRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load rooms");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, canReadOverview]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(activePage), 220);
    return () => window.clearTimeout(id);
  }, [load, activePage]);

  useAdminRealtime(["rooms", "system"], () => {
    void load(activePage);
  });

  const fetchDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await adminFetch<RoomDetailPayload>(`/api/admin/rooms/${encodeURIComponent(id)}`);
      setDetail(res);
      setSelected(res.room);
    } catch (err) {
      setDetail(null);
      setDetailError(err instanceof Error ? err.message : "Failed to load room details");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!roomId) {
      setSelected(null);
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    const match = itemsRef.current.find((item) => item.roomId === roomId);
    setSelected(match ?? null);
    setDetail(null);
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    adminFetch<RoomDetailPayload>(`/api/admin/rooms/${encodeURIComponent(roomId)}`)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setSelected(res.room);
      })
      .catch((err) => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(err instanceof Error ? err.message : "Failed to load room details");
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  const openRoom = useCallback(
    (r: AdminRoomRow) => {
      setSelected(r);
      const next = new URLSearchParams(searchParams);
      if (r.roomId !== roomId) next.delete("tab");
      const qs = next.toString();
      navigate(`/rooms/${encodeURIComponent(r.roomId)}${qs ? `?${qs}` : ""}`);
    },
    [navigate, searchParams, roomId],
  );

  const closeRoom = useCallback(() => {
    setSelected(null);
    setDetail(null);
    setDetailError(null);
    const next = new URLSearchParams(searchParams);
    next.delete("tab");
    const qs = next.toString();
    navigate(`/rooms${qs ? `?${qs}` : ""}`);
  }, [navigate, searchParams]);

  const visibleItems = useMemo(() => {
    if (!policyFilter) return items;
    return items.filter((r) => r.access_policy === policyFilter);
  }, [items, policyFilter]);

  const handleConfirmAction = async (reason: string) => {
    if (!selected || !confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction === "end") {
        await adminFetch(`/api/admin/rooms/${selected.roomId}/end`, {
          method: "POST",
          body: { reason },
        });
        toast.push(`Ended room "${selected.roomTitle || selected.roomId}".`, "success");
        setConfirmAction(null);
        await load(activePage);
        void fetchDetail(selected.roomId);
      } else {
        const nextDisabled = !selected.isChatDisabled;
        await adminFetch(`/api/admin/rooms/${selected.roomId}/chat`, {
          method: "PATCH",
          body: { isChatDisabled: nextDisabled, reason },
        });
        toast.push(`${nextDisabled ? "Disabled" : "Enabled"} chat for "${selected.roomTitle || selected.roomId}".`, "success");
        setConfirmAction(null);
        await load(activePage);
        void fetchDetail(selected.roomId);
      }
    } catch (err) {
      toast.push(err instanceof Error ? err.message : "Room action failed", "danger");
    } finally {
      setBusy(false);
    }
  };

  const endedTotal = overview ? overview.rooms.ended + overview.rooms.expired : "—";
  const liveParticipants = detail?.room.liveRoster ?? [];
  const canEndSelected = selected ? selected.status === "active" || selected.status === "scheduled" : false;

  return (
    <div className="cw-dash">
      {/* Header */}
      <div className="cw-dash-header">
        <div>
          <h1 className="cw-dash-title">Rooms</h1>
          <p className="cw-dash-subtitle">Monitor and manage active, scheduled, and past watch rooms.</p>
        </div>
        <div className="cw-dash-header-right">
          <Button size="sm" leftIcon={<RefreshCw size={14} />} loading={loading} onClick={() => void load(activePage)}>
            Refresh
          </Button>
        </div>
      </div>

      {/* 4 Live KPI Cards */}
      <div ref={kpiRef} className="cw-dash-kpi-grid">
        <RoomsKpi
          icon={<Play size={20} />}
          label="Active Rooms"
          value={overview?.rooms.active ?? "—"}
          trend={
            overview?.trends
              ? {
                  pct: overview.trends.rooms.changePct,
                  label: "vs. last 7 days",
                  fallbackText: overview.trends.rooms.current ? `+${overview.trends.rooms.current} new` : "—",
                }
              : undefined
          }
        />
        <RoomsKpi
          icon={<Calendar size={20} />}
          label="Permanent Rooms"
          value={overview?.rooms.permanent ?? "—"}
          trend={
            overview
              ? {
                  pct: computeSharePct(overview.rooms.permanent, overview.rooms.total),
                  label: "of rooms",
                  isShare: true,
                }
              : undefined
          }
        />
        <RoomsKpi
          icon={<CheckCircle2 size={20} />}
          label="Ended / Expired"
          value={endedTotal}
          trend={
            overview && typeof endedTotal === "number"
              ? {
                  pct: computeSharePct(endedTotal, overview.rooms.total),
                  label: "of rooms",
                  isShare: true,
                }
              : undefined
          }
        />
        <RoomsKpi
          icon={<Users size={20} />}
          label="Live Participants"
          value={overview?.rooms.liveParticipants ?? "—"}
          trend={
            overview
              ? {
                  pct: computeSharePct(overview.rooms.liveParticipants, overview.rooms.activeCapacity ?? 0),
                  label: "of active cap",
                  isShare: true,
                }
              : undefined
          }
        />
      </div>

      {/* Filters & View Switch */}
      <div className="cw-users-toolbar">
        <SearchInput
          value={search}
          onChange={(val) =>
            updateParams((next) => {
              if (val) next.set("q", val);
              else next.delete("q");
              next.delete("page");
            }, true)
          }
          placeholder="Search rooms by title, ID, or joining code..."
          ariaLabel="Search rooms"
        />
        <FilterDropdown
          label="Status"
          value={statusFilter}
          onChange={(val) =>
            updateParams((next) => {
              if (val) next.set("status", val);
              else next.delete("status");
              next.delete("page");
            }, false)
          }
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
            { value: "scheduled", label: "Scheduled" },
            { value: "ended", label: "Ended" },
            { value: "expired", label: "Expired" },
          ]}
        />
        <FilterDropdown
          label="Policy"
          value={policyFilter}
          onChange={(val) =>
            updateParams((next) => {
              if (val) next.set("policy", val);
              else next.delete("policy");
              next.delete("page");
            }, false)
          }
          options={[
            { value: "open", label: "Open" },
            { value: "passcode", label: "Passcode" },
          ]}
        />
        <div style={{ marginLeft: "auto" }}>
          <SegmentedControl<"list" | "grid">
            ariaLabel="View mode"
            value={viewMode}
            onChange={(val) =>
              updateParams((next) => {
                if (val === "list") next.delete("view");
                else next.set("view", val);
              }, true)
            }
            options={[
              { value: "list", label: "List", icon: <List size={14} /> },
              { value: "grid", label: "Cards", icon: <LayoutGrid size={14} /> },
            ]}
          />
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => void load(activePage)} />}

      {/* Split Pane: Table/Grid + Right Detail Panel */}
      <div className={`cw-users-layout${isDrawerOpen ? "" : " no-detail"}`}>
        <div className="cw-table-wrap">
          {loading ? (
            <div style={{ padding: "var(--space-4)", display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} height={42} />
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <EmptyState
              title="No matching rooms"
              description="Adjust your search query or filters to see watch rooms."
              action={
                (search || statusFilter || policyFilter) ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      updateParams((next) => {
                        next.delete("q");
                        next.delete("status");
                        next.delete("policy");
                        next.delete("page");
                      }, false)
                    }
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : viewMode === "list" ? (
            <div className="cw-table-scroll">
              <table className="cw-table">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Host</th>
                    <th>Policy</th>
                    <th>Participants</th>
                    <th>Status</th>
                    <th>Updated</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((r) => {
                    const isSel = (roomId ?? selected?.roomId) === r.roomId;
                    const locked = isRoomPrivate(r);
                    return (
                      <tr
                        key={r.roomId}
                        className={isSel ? "is-selected" : undefined}
                        style={{ cursor: "pointer" }}
                        onClick={() => openRoom(r)}
                      >
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <span className="cw-room-thumb" aria-hidden="true">
                              <img src="/brand/cowatch-admin-mark.webp" alt="" />
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div className="cw-room-title-line">
                                <span style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", whiteSpace: "nowrap" }}>
                                  {r.roomTitle || "Untitled Room"}
                                </span>
                                {locked && <Lock size={12} aria-label="Protected room" style={{ color: "var(--text-muted)", flexShrink: 0 }} />}
                              </div>
                              <div className="cw-mono" style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                                {r.joining_id || r.roomId.slice(0, 8)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                          {r.owner_display_name || r.owner_username || r.owner_id.slice(0, 8)}
                        </td>
                        <td>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <StatusBadge
                              tone={r.access_policy === "passcode" ? "brand" : "neutral"}
                              value={r.access_policy}
                              label={r.access_policy === "passcode" ? "Passcode" : "Open"}
                            />
                            {r.isChatDisabled && (
                              <StatusBadge tone="warning" value="warning" label="Chat off" />
                            )}
                          </div>
                        </td>
                        <td className="cw-tabular" style={{ color: "var(--text-primary)", whiteSpace: "nowrap" }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                            <Users size={13} style={{ color: "var(--text-muted)" }} />
                            {r.liveParticipants} / {r.max_participants}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <StatusBadge value={r.status} label={roomStatusLabel(r.status)} />
                            {r.isPermanent && <StatusBadge tone="info" value="info" label="Permanent" />}
                          </div>
                        </td>
                        <td style={{ color: "var(--text-muted)", fontSize: "var(--text-sm)", whiteSpace: "nowrap" }}>
                          <RelativeTime value={r.lastUpdateTime || r.creationTime} />
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <IconButton
                            size="sm"
                            label={`Inspect ${r.roomTitle || r.roomId}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openRoom(r);
                            }}
                          >
                            <MoreHorizontal size={15} />
                          </IconButton>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="cw-users-card-grid">
              {visibleItems.map((r) => {
                const locked = isRoomPrivate(r);
                return (
                  <button
                    key={r.roomId}
                    type="button"
                    className={`cw-users-card-item${(roomId ?? selected?.roomId) === r.roomId ? " is-selected" : ""}`}
                    onClick={() => openRoom(r)}
                  >
                    <div className="cw-room-card-banner">
                      <img src="/brand/cowatch-admin-mark.webp" alt="" />
                      <StatusBadge value={r.status} label={roomStatusLabel(r.status)} />
                    </div>
                    <div className="cw-room-title-line">
                      <strong style={{ color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {r.roomTitle || "Untitled Room"}
                      </strong>
                      {locked && <Lock size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />}
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                      Host: {r.owner_display_name || r.owner_username || r.owner_id.slice(0, 8)}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                      <span className="cw-tabular" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>
                        <Users size={12} /> {r.liveParticipants} / {r.max_participants}
                      </span>
                      <StatusBadge
                        tone={r.access_policy === "passcode" ? "brand" : "neutral"}
                        value={r.access_policy}
                        label={r.access_policy === "passcode" ? "Passcode" : "Open"}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <Pagination
            page={activePage}
            pageSize={pagination.limit}
            total={pagination.total}
            onPageChange={(p) =>
              updateParams((next) => {
                if (p <= 1) next.delete("page");
                else next.set("page", String(p));
              }, false)
            }
          />
        </div>

        {/* Right Docked Detail Panel (Modal Bottom Sheet on Mobile) */}
        <ResponsiveDetailPanel
          open={isDrawerOpen}
          ariaLabel="Room details"
          onClose={closeRoom}
          panelRef={detailRef}
        >
            {!selected && detailLoading ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                <Skeleton height={80} />
                <Skeleton height={22} />
                <Skeleton height={22} />
              </div>
            ) : !selected && detailError ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <IconButton size="sm" label="Close room details" onClick={closeRoom}>
                    <X size={16} />
                  </IconButton>
                </div>
                <ErrorState message={detailError} onRetry={roomId ? () => void fetchDetail(roomId) : undefined} />
              </div>
            ) : selected ? (
              <>
                <div className="cw-room-banner">
                  <div className="cw-room-banner-top">
                    <StatusBadge value={selected.status} label={roomStatusLabel(selected.status)} />
                    <IconButton size="sm" label="Close room details" onClick={closeRoom}>
                      <X size={16} />
                    </IconButton>
                  </div>
                  <img src="/brand/cowatch-admin-mark.webp" alt="" />
                </div>

            <div>
              <div className="cw-room-title-line" style={{ width: "100%" }}>
                <h2 style={{ margin: 0, fontSize: "var(--text-lg)", fontWeight: "var(--weight-bold)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {selected.roomTitle || "Untitled Room"}
                </h2>
                {isRoomPrivate(selected) && <Lock size={14} style={{ color: "var(--text-muted)", flexShrink: 0 }} />}
              </div>
              <div style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span className="cw-mono" style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                  {selected.joining_id || selected.roomId.slice(0, 8)}
                </span>
                <CopyButton value={selected.roomId} label="Copy room ID" />
                {selected.liveInMemory && <StatusBadge tone="success" value="ok" label="Live now" />}
              </div>
            </div>

            <div className="cw-users-detail-meta">
              <div className="cw-users-detail-row">
                <span className="cw-users-detail-label"><Users size={14} /> Hosted by</span>
                <span className="cw-users-detail-value">
                  {selected.owner_display_name || selected.owner_username || selected.owner_id.slice(0, 8)}
                </span>
              </div>
              <div className="cw-users-detail-row">
                <span className="cw-users-detail-label"><Calendar size={14} /> Created</span>
                <span className="cw-users-detail-value cw-tabular">
                  {formatDate(detail?.room.startedAt || selected.creationTime)}
                </span>
              </div>
              <div className="cw-users-detail-row">
                <span className="cw-users-detail-label"><Shield size={14} /> Policy</span>
                <span className="cw-users-detail-value">
                  {selected.access_policy === "passcode" ? "Passcode" : "Open"}
                  {selected.participants_locked ? " · Locked" : ""}
                </span>
              </div>
              <div className="cw-users-detail-row">
                <span className="cw-users-detail-label"><Radio size={14} /> Capacity</span>
                <span className="cw-users-detail-value cw-tabular">
                  {selected.liveParticipants} / {selected.max_participants}
                </span>
              </div>
            </div>

            <Tabs
              ariaLabel="Room detail tabs"
              value={detailTab}
              onChange={(tab) =>
                updateParams((next) => {
                  if (tab === "participants") next.delete("tab");
                  else next.set("tab", tab);
                }, false)
              }
              options={[
                { value: "participants", label: "Participants", count: liveParticipants.length || detail?.admissions.length },
                { value: "settings", label: "Settings" },
                { value: "activity", label: "Activity", count: (detail?.lifecycleEvents.length ?? 0) + (detail?.bans.length ?? 0) },
              ]}
            />

            {detailLoading ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                <Skeleton height={22} />
                <Skeleton height={22} />
                <Skeleton height={22} />
              </div>
            ) : detailError ? (
              <ErrorState message={detailError} onRetry={() => void fetchDetail(selected.roomId)} />
            ) : detailTab === "participants" ? (
              <div>
                {liveParticipants.length > 0 ? (
                  liveParticipants.map((p) => (
                    <div key={p.id} className="cw-room-sublist-item">
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <Avatar name={p.name || p.id} size="sm" />
                        <span style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {p.name || p.id.slice(0, 8)}
                        </span>
                      </div>
                      <StatusBadge
                        tone={p.id === selected.owner_id ? "brand" : "success"}
                        value={p.id === selected.owner_id ? "host" : "active"}
                        label={p.id === selected.owner_id ? "Host" : "Live"}
                      />
                    </div>
                  ))
                ) : detail && detail.admissions.length > 0 ? (
                  detail.admissions.slice(0, 8).map((a) => (
                    <div key={a.id} className="cw-room-sublist-item">
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <Avatar name={a.display_name || a.username || a.user_id || "Guest"} size="sm" />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {a.display_name || a.username || (a.user_id ? a.user_id.slice(0, 8) : "Guest")}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                            {a.admission_method} · <RelativeTime value={a.admitted_at} />
                          </div>
                        </div>
                      </div>
                      {a.revoked_at ? <StatusBadge tone="danger" value="revoked" label="Revoked" /> : <StatusBadge tone="neutral" value="admitted" label="Admitted" />}
                    </div>
                  ))
                ) : (
                  <EmptyState title="No participants recorded" description="No live roster or admission history yet." />
                )}
              </div>
            ) : detailTab === "settings" ? (
              <div className="cw-users-detail-meta">
                {detail?.room.roomDescription && (
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)", paddingBottom: "var(--space-2)", borderBottom: "1px solid var(--divider)" }}>
                    {detail.room.roomDescription}
                  </div>
                )}
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><MessageSquare size={14} /> Chat</span>
                  <span className="cw-users-detail-value">{selected.isChatDisabled ? "Disabled" : "Enabled"}</span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Lock size={14} /> Participants Locked</span>
                  <span className="cw-users-detail-value">{selected.participants_locked ? "Yes" : "No"}</span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Calendar size={14} /> Permanent</span>
                  <span className="cw-users-detail-value">{selected.isPermanent ? "Yes" : "No"}</span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Clock size={14} /> Expires</span>
                  <span className="cw-users-detail-value cw-tabular">
                    {selected.expiresAt ? formatDate(selected.expiresAt) : "Never"}
                  </span>
                </div>
                {detail?.room.owner_email && (
                  <div className="cw-users-detail-row">
                    <span className="cw-users-detail-label">Owner Email</span>
                    <span className="cw-users-detail-value">{detail.room.owner_email}</span>
                  </div>
                )}
              </div>
            ) : (
              <div>
                {detail && (detail.lifecycleEvents.length > 0 || detail.bans.length > 0) ? (
                  <>
                    {detail.lifecycleEvents.slice(0, 8).map((ev) => (
                      <div key={ev.id} className="cw-room-sublist-item" style={{ alignItems: "flex-start" }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)" }}>{ev.event}</div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                            {ev.previousStatus || "—"} → {ev.newStatus || "—"}
                            {ev.reason ? ` · ${ev.reason}` : ""}
                          </div>
                        </div>
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                          <RelativeTime value={ev.timestamp} />
                        </span>
                      </div>
                    ))}
                    {detail.bans.slice(0, 5).map((b) => (
                      <div key={b.id} className="cw-room-sublist-item" style={{ alignItems: "flex-start" }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ color: "var(--status-danger-fg)", fontWeight: "var(--weight-medium)" }}>
                            Ban: {b.username || b.client_identity.slice(0, 12)}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                            {b.reason || "No reason provided"}
                          </div>
                        </div>
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                          <RelativeTime value={b.created_at} />
                        </span>
                      </div>
                    ))}
                  </>
                ) : (
                  <EmptyState title="No room activity" description="No lifecycle events or bans recorded for this room." />
                )}
              </div>
            )}

            {canModerate && (
              <div className="cw-users-detail-actions">
                <Button
                  size="sm"
                  leftIcon={selected.isChatDisabled ? <MessageSquare size={13} /> : <MessageSquareOff size={13} />}
                  onClick={() => setConfirmAction("chat")}
                >
                  {selected.isChatDisabled ? "Enable Chat" : "Disable Chat"}
                </Button>
                {canEndSelected && (
                  <Button
                    size="sm"
                    variant="danger-subtle"
                    onClick={() => setConfirmAction("end")}
                  >
                    End Room
                  </Button>
                )}
              </div>
            )}
              </>
            ) : null}
          </ResponsiveDetailPanel>
      </div>

      {/* Room Moderation Confirmation Dialog (Tier 2 reason required) */}
      <ConfirmationDialog
        open={Boolean(selected && confirmAction)}
        tier="reason-required"
        title={
          confirmAction === "end"
            ? "End Active Room"
            : selected?.isChatDisabled
              ? "Enable Room Chat"
              : "Disable Room Chat"
        }
        description={
          selected
            ? confirmAction === "end"
              ? `This will immediately terminate "${selected.roomTitle || selected.roomId}" and disconnect live participants.`
              : `This will ${selected.isChatDisabled ? "re-enable" : "disable"} chat in "${selected.roomTitle || selected.roomId}".`
            : ""
        }
        confirmLabel={
          confirmAction === "end"
            ? "End Room"
            : selected?.isChatDisabled
              ? "Enable Chat"
              : "Disable Chat"
        }
        destructive={confirmAction === "end" || !selected?.isChatDisabled}
        loading={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={({ reason }) => void handleConfirmAction(reason)}
      />
    </div>
  );
};
