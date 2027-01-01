import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Ban,
  Calendar,
  Clock,
  LayoutGrid,
  List,
  MoreHorizontal,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { formatRoleLabel } from "../lib/permissions";
import { useCountUp, useOverlayAnimation, useStaggerChildren } from "../theme/motion";
import { Button, CopyButton, IconButton, Pagination, SegmentedControl, Tabs } from "../components/ui/index";
import { Avatar, computeSharePct, EmptyState, FilterDropdown, KpiTrend, RelativeTime, SearchInput, StatusBadge, type KpiTrendProps } from "../components/data-display";
import { FormError, FormField, Textarea, TextInput } from "../components/forms";
import { ConfirmationDialog, ErrorState, Modal, ResponsiveDetailPanel, Skeleton, useToast } from "../components/feedback";
import type { AdminUserRow, OverviewData, PaginatedResponse } from "../types";

interface UserDetailPayload {
  user: AdminUserRow & { auth_provider?: string | null; last_sign_in_at?: string | null };
  rooms: Array<{ roomId: string; joining_id: string | null; roomTitle: string | null; status: string; isPermanent: boolean; creationTime: string }>;
  reportsAgainst: Array<{ id: string; category: string; reason: string; status: string; created_at: string }>;
  roomBans: Array<{ id: string; roomId: string; reason: string | null; created_at: string }>;
}

const UsersKpi: React.FC<{ icon: React.ReactNode; label: string; value: number | string; trend?: KpiTrendProps }> = ({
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

function roleBadgeTone(role: string | null | undefined): "neutral" | "brand" | "info" {
  if (role === "super_admin" || role === "admin") return "brand";
  if (role === "moderator" || role === "support") return "info";
  return "neutral";
}

function isUserSuspended(u: AdminUserRow): boolean {
  return Boolean(u.suspended || (u.banned_until && new Date(u.banned_until) > new Date()));
}

const VALID_USER_ROLES = new Set(["user", "super_admin", "moderator", "support", "analyst"]);
const VALID_VERIFIED_FILTERS = new Set(["true", "false"]);
const VALID_USER_VIEWS = new Set<"list" | "grid">(["list", "grid"]);
const VALID_USER_TABS = new Set<"overview" | "rooms" | "reports">(["overview", "rooms", "reports"]);

function parsePositivePage(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export const UsersPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("users:write");
  const canManageAccess = hasPermission("access:manage");
  const navigate = useNavigate();
  const { userId } = useParams<{ userId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const kpiRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  const search = searchParams.get("q") ?? "";
  const rawVerified = searchParams.get("verified") ?? "";
  const verifiedFilter = VALID_VERIFIED_FILTERS.has(rawVerified) ? rawVerified : "";
  const rawRole = searchParams.get("role") ?? "";
  const roleFilter = VALID_USER_ROLES.has(rawRole) ? rawRole : "";
  const rawView = searchParams.get("view");
  const viewMode: "list" | "grid" =
    rawView && VALID_USER_VIEWS.has(rawView as "list" | "grid") ? (rawView as "list" | "grid") : "list";
  const activePage = parsePositivePage(searchParams.get("page"));
  const rawTab = searchParams.get("tab");
  const detailTab: "overview" | "rooms" | "reports" =
    rawTab && VALID_USER_TABS.has(rawTab as "overview" | "rooms" | "reports")
      ? (rawTab as "overview" | "rooms" | "reports")
      : "overview";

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
  const [adminCount, setAdminCount] = useState<number | null>(null);
  const [items, setItems] = useState<AdminUserRow[]>([]);
  const [pagination, setPagination] = useState({ page: activePage, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<AdminUserRow | null>(null);
  const [detail, setDetail] = useState<UserDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [accessDialogOpen, setAccessDialogOpen] = useState(false);
  const [suspendDialogOpen, setSuspendDialogOpen] = useState(false);
  const [suspendDuration, setSuspendDuration] = useState("24");
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  const isDrawerOpen = Boolean(userId || selected);
  useStaggerChildren(kpiRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: overview?.generatedAt });
  useOverlayAnimation(detailRef, isDrawerOpen, "drawer");

  const load = useCallback(async (page: number) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: "20" });
    if (search.trim()) params.set("q", search.trim());
    if (verifiedFilter) params.set("verified", verifiedFilter);
    try {
      const [usersRes, ovRes, memRes] = await Promise.all([
        adminFetch<PaginatedResponse<AdminUserRow>>(`/api/admin/users?${params}`),
        hasPermission("overview:read") ? adminFetch<OverviewData>("/api/admin/overview").catch(() => null) : Promise.resolve(null),
        canManageAccess ? adminFetch<{ members: Array<{ revoked_at: string | null }> }>("/api/admin/access/members").catch(() => null) : Promise.resolve(null),
      ]);
      setItems(usersRes.items);
      setPagination(usersRes.pagination);
      if (ovRes) setOverview(ovRes);
      if (memRes) setAdminCount(memRes.members.filter((m) => !m.revoked_at).length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, [search, verifiedFilter, hasPermission, canManageAccess]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(activePage), 220);
    return () => window.clearTimeout(id);
  }, [load, activePage]);

  useAdminRealtime(["users", "subscriptions"], () => {
    void load(activePage);
  });

  const fetchDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await adminFetch<UserDetailPayload>(`/api/admin/users/${encodeURIComponent(id)}`);
      setDetail(res);
      setSelected(res.user);
    } catch (err) {
      setDetail(null);
      setDetailError(err instanceof Error ? err.message : "Failed to load user details");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) {
      setSelected(null);
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    const match = itemsRef.current.find((item) => item.id === userId);
    setSelected(match ?? null);
    setDetail(null);
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    adminFetch<UserDetailPayload>(`/api/admin/users/${encodeURIComponent(userId)}`)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setSelected(res.user);
      })
      .catch((err) => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(err instanceof Error ? err.message : "Failed to load user details");
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const openUser = useCallback(
    (u: AdminUserRow) => {
      setSelected(u);
      const next = new URLSearchParams(searchParams);
      if (u.id !== userId) next.delete("tab");
      const qs = next.toString();
      navigate(`/users/${encodeURIComponent(u.id)}${qs ? `?${qs}` : ""}`);
    },
    [navigate, searchParams, userId],
  );

  const closeUser = useCallback(() => {
    setSelected(null);
    setDetail(null);
    setDetailError(null);
    const next = new URLSearchParams(searchParams);
    next.delete("tab");
    const qs = next.toString();
    navigate(`/users${qs ? `?${qs}` : ""}`);
  }, [navigate, searchParams]);

  const visibleItems = useMemo(() => {
    if (!roleFilter) return items;
    if (roleFilter === "user") return items.filter((u) => !u.admin_role);
    return items.filter((u) => u.admin_role === roleFilter);
  }, [items, roleFilter]);

  const handleToggleAccess = async (reason: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/users/${selected.id}/access`, {
        method: "PATCH",
        body: { enabled: !selected.rooms_enabled, reason },
      });
      toast.push(`Updated room access for ${selected.email}.`, "success");
      setAccessDialogOpen(false);
      await load(activePage);
      void fetchDetail(selected.id);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : "Failed to update room access", "danger");
    } finally {
      setBusy(false);
    }
  };

  const handleSuspendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSuspendError(null);
    if (suspendReason.trim().length < 5) {
      setSuspendError("Please provide a reason (at least 5 characters).");
      return;
    }
    const currentlySuspended = isUserSuspended(selected);
    setBusy(true);
    try {
      await adminFetch(`/api/admin/users/${selected.id}/suspension`, {
        method: "POST",
        body: {
          suspended: !currentlySuspended,
          reason: suspendReason.trim(),
          ...(currentlySuspended ? {} : { durationHours: Number(suspendDuration) || 0 }),
        },
      });
      toast.push(currentlySuspended ? `Restored ${selected.email}.` : `Suspended ${selected.email}.`, "success");
      setSuspendDialogOpen(false);
      setSuspendReason("");
      await load(activePage);
      closeUser();
    } catch (err) {
      setSuspendError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const selectedSuspended = selected ? isUserSuspended(selected) : false;

  return (
    <div className="cw-dash">
      {/* Header */}
      <div className="cw-dash-header">
        <div>
          <h1 className="cw-dash-title">Users</h1>
          <p className="cw-dash-subtitle">Manage platform users, verification status, and account restrictions.</p>
        </div>
        <div className="cw-dash-header-right">
          <Button size="sm" leftIcon={<RefreshCw size={14} />} loading={loading} onClick={() => void load(activePage)}>
            Refresh
          </Button>
          {canManageAccess && (
            <Button variant="primary" size="sm" leftIcon={<UserCog size={14} />} onClick={() => navigate("/access")}>
              Access Control
            </Button>
          )}
        </div>
      </div>

      {/* 4 Live KPI Cards */}
      <div ref={kpiRef} className="cw-dash-kpi-grid">
        <UsersKpi
          icon={<Users size={20} />}
          label="Total Users"
          value={overview?.users.total ?? pagination.total}
          trend={
            overview?.trends
              ? {
                  pct: overview.trends.users.changePct,
                  label: "vs. last 7 days",
                  fallbackText: overview.trends.users.current ? `+${overview.trends.users.current} new` : "—",
                }
              : undefined
          }
        />
        <UsersKpi
          icon={<ShieldCheck size={20} />}
          label="Verified"
          value={overview?.users.verified ?? "—"}
          trend={
            overview
              ? {
                  pct: computeSharePct(overview.users.verified, overview.users.total),
                  label: "of users",
                  isShare: true,
                }
              : undefined
          }
        />
        <UsersKpi
          icon={<Shield size={20} />}
          label="Admins"
          value={adminCount ?? "—"}
          trend={
            overview && adminCount !== null
              ? {
                  pct: computeSharePct(adminCount, overview.users.total),
                  label: "of users",
                  isShare: true,
                }
              : undefined
          }
        />
        <UsersKpi
          icon={<Ban size={20} />}
          label="Restricted"
          value={overview?.users.disabled_rooms ?? "—"}
          trend={
            overview
              ? {
                  pct: computeSharePct(overview.users.disabled_rooms, overview.users.total),
                  label: "of users",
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
          placeholder="Search users by name or email..."
          ariaLabel="Search users"
        />
        <FilterDropdown
          label="Roles"
          value={roleFilter}
          onChange={(val) =>
            updateParams((next) => {
              if (val) next.set("role", val);
              else next.delete("role");
              next.delete("page");
            }, false)
          }
          options={[
            { value: "user", label: "User" },
            { value: "super_admin", label: "Super Admin" },
            { value: "moderator", label: "Moderator" },
            { value: "support", label: "Support" },
            { value: "analyst", label: "Analyst" },
          ]}
        />
        <FilterDropdown
          label="Status"
          value={verifiedFilter}
          onChange={(val) =>
            updateParams((next) => {
              if (val) next.set("verified", val);
              else next.delete("verified");
              next.delete("page");
            }, false)
          }
          options={[
            { value: "true", label: "Verified" },
            { value: "false", label: "Unverified" },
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
                <Skeleton key={i} height={38} />
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <EmptyState
              title="No matching users"
              description="Adjust your search query or filters to see accounts."
              action={
                (search || verifiedFilter || roleFilter) ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      updateParams((next) => {
                        next.delete("q");
                        next.delete("verified");
                        next.delete("role");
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
                    <th>User</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Joined At</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((u) => {
                    const suspended = isUserSuspended(u);
                    const statusVal = suspended ? "suspended" : !u.rooms_enabled ? "disabled" : u.email_confirmed_at ? "active" : "pending";
                    const statusLabel = suspended ? "Suspended" : !u.rooms_enabled ? "Restricted" : u.email_confirmed_at ? "Active" : "Unverified";
                    const isSel = (userId ?? selected?.id) === u.id;
                    return (
                      <tr
                        key={u.id}
                        className={isSel ? "is-selected" : undefined}
                        style={{ cursor: "pointer" }}
                        onClick={() => openUser(u)}
                      >
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <Avatar name={u.display_name || u.username || u.email} size="sm" />
                            <span style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", whiteSpace: "nowrap" }}>
                              {u.display_name || u.username || "—"}
                            </span>
                          </div>
                        </td>
                        <td style={{ color: "var(--text-secondary)" }}>{u.email}</td>
                        <td>
                          <StatusBadge
                            tone={roleBadgeTone(u.admin_role)}
                            value={u.admin_role || "user"}
                            label={u.admin_role ? formatRoleLabel(u.admin_role) : "User"}
                          />
                        </td>
                        <td>
                          <StatusBadge value={statusVal} label={statusLabel} />
                        </td>
                        <td style={{ color: "var(--text-muted)", fontSize: "var(--text-sm)", whiteSpace: "nowrap" }}>
                          <RelativeTime value={u.created_at} />
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <IconButton
                            size="sm"
                            label={`Inspect ${u.email}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openUser(u);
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
              {visibleItems.map((u) => {
                const suspended = isUserSuspended(u);
                const statusVal = suspended ? "suspended" : !u.rooms_enabled ? "disabled" : u.email_confirmed_at ? "active" : "pending";
                const statusLabel = suspended ? "Suspended" : !u.rooms_enabled ? "Restricted" : u.email_confirmed_at ? "Active" : "Unverified";
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`cw-users-card-item${(userId ?? selected?.id) === u.id ? " is-selected" : ""}`}
                    onClick={() => openUser(u)}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <Avatar name={u.display_name || u.username || u.email} size="md" />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {u.display_name || u.username || "—"}
                        </div>
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {u.email}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <StatusBadge tone={roleBadgeTone(u.admin_role)} value={u.admin_role || "user"} label={u.admin_role ? formatRoleLabel(u.admin_role) : "User"} />
                      <StatusBadge value={statusVal} label={statusLabel} />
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
          ariaLabel="User details"
          onClose={closeUser}
          panelRef={detailRef}
        >
            {!selected && detailLoading ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                <Skeleton height={44} />
                <Skeleton height={18} />
                <Skeleton height={18} />
              </div>
            ) : !selected && detailError ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <IconButton size="sm" label="Close details" onClick={closeUser}>
                    <X size={16} />
                  </IconButton>
                </div>
                <ErrorState message={detailError} onRetry={userId ? () => void fetchDetail(userId) : undefined} />
              </div>
            ) : selected ? (
              <>
                <div className="cw-users-detail-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                    <Avatar name={selected.display_name || selected.username || selected.email} size="lg" />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: "var(--weight-bold)", fontSize: "var(--text-md)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {selected.display_name || selected.username || selected.email}
                      </div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {selected.email}
                      </div>
                      <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
                        <StatusBadge
                          value={selectedSuspended ? "suspended" : !selected.rooms_enabled ? "disabled" : selected.email_confirmed_at ? "active" : "pending"}
                          label={selectedSuspended ? "Suspended" : !selected.rooms_enabled ? "Restricted" : selected.email_confirmed_at ? "Active" : "Unverified"}
                        />
                        <CopyButton value={selected.id} label="Copy user ID" />
                      </div>
                    </div>
                  </div>
                  <IconButton size="sm" label="Close details" onClick={closeUser}>
                    <X size={16} />
                  </IconButton>
                </div>

                <Tabs
                  ariaLabel="User detail tabs"
                  value={detailTab}
                  onChange={(tab) =>
                    updateParams((next) => {
                      if (tab === "overview") next.delete("tab");
                      else next.set("tab", tab);
                    }, false)
                  }
                  options={[
                    { value: "overview", label: "Overview" },
                    { value: "rooms", label: "Rooms", count: detail?.rooms.length },
                    { value: "reports", label: "Reports", count: (detail?.reportsAgainst.length ?? 0) + (detail?.roomBans.length ?? 0) },
                  ]}
                />

                {detailLoading ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                    <Skeleton height={18} />
                    <Skeleton height={18} />
                    <Skeleton height={18} />
                  </div>
                ) : detailError ? (
                  <ErrorState message={detailError} onRetry={() => void fetchDetail(selected.id)} />
                ) : detailTab === "overview" ? (
              <div className="cw-users-detail-meta">
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Users size={14} /> Role</span>
                  <span className="cw-users-detail-value">
                    {selected.admin_role ? formatRoleLabel(selected.admin_role) : "User"}
                  </span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><ShieldCheck size={14} /> Email Verified</span>
                  <span className="cw-users-detail-value">{selected.email_confirmed_at ? "Yes" : "No"}</span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Shield size={14} /> Plan / Rooms</span>
                  <span className="cw-users-detail-value cw-mono">
                    {selected.plan_id || "free"} · {selected.total_rooms}
                  </span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Calendar size={14} /> Joined</span>
                  <span className="cw-users-detail-value cw-tabular">{formatDate(selected.created_at)}</span>
                </div>
                <div className="cw-users-detail-row">
                  <span className="cw-users-detail-label"><Clock size={14} /> Last Active</span>
                  <span className="cw-users-detail-value cw-tabular">
                    {detail?.user.last_sign_in_at ? formatDate(detail.user.last_sign_in_at) : "—"}
                  </span>
                </div>
              </div>
            ) : detailTab === "rooms" ? (
              detail && detail.rooms.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                  {detail.rooms.map((r) => (
                    <div key={r.roomId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--divider)" }}>
                      <span style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {r.roomTitle || r.joining_id || r.roomId.slice(0, 8)}
                      </span>
                      <StatusBadge value={r.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="No rooms owned" />
              )
            ) : (
              (detail && (detail.reportsAgainst.length > 0 || detail.roomBans.length > 0)) ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                  {detail.reportsAgainst.map((rep) => (
                    <div key={rep.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--divider)" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong style={{ fontSize: "var(--text-sm)", color: "var(--text-heading)" }}>{rep.category}</strong>
                        <StatusBadge value={rep.status} />
                      </div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>{rep.reason}</div>
                    </div>
                  ))}
                  {detail.roomBans.map((b) => (
                    <div key={b.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--divider)" }}>
                      <strong style={{ fontSize: "var(--text-sm)", color: "var(--status-danger-fg)" }}>Room Ban</strong>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>{b.reason || "No reason provided"}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="No reports or bans" />
              )
            )}

            {canWrite && (
              <div className="cw-users-detail-actions">
                <Button size="sm" onClick={() => setAccessDialogOpen(true)}>
                  {selected.rooms_enabled ? "Restrict Rooms" : "Enable Rooms"}
                </Button>
                <Button
                  size="sm"
                  variant={selectedSuspended ? "secondary" : "danger-subtle"}
                  leftIcon={<Ban size={13} />}
                  onClick={() => {
                    setSuspendReason("");
                    setSuspendError(null);
                    setSuspendDialogOpen(true);
                  }}
                >
                  {selectedSuspended ? "Restore" : "Suspend"}
                </Button>
                {canManageAccess && (
                  <Button size="sm" variant="ghost" leftIcon={<UserCog size={13} />} onClick={() => navigate("/access")}>
                    Role
                  </Button>
                )}
              </div>
            )}
              </>
            ) : null}
          </ResponsiveDetailPanel>
      </div>

      {/* Room Access Restriction (Tier 2 mandatory reason) */}
      <ConfirmationDialog
        open={accessDialogOpen && Boolean(selected)}
        tier="reason-required"
        title={selected?.rooms_enabled ? "Restrict room creation" : "Enable room creation"}
        description={
          selected
            ? `This will ${selected.rooms_enabled ? "block" : "allow"} ${selected.email} from creating watch rooms.`
            : ""
        }
        confirmLabel={selected?.rooms_enabled ? "Restrict Rooms" : "Enable Rooms"}
        destructive={Boolean(selected?.rooms_enabled)}
        loading={busy}
        onCancel={() => setAccessDialogOpen(false)}
        onConfirm={({ reason }) => void handleToggleAccess(reason)}
      />

      {/* Account Suspension / Restoration Modal */}
      <Modal
        open={suspendDialogOpen && Boolean(selected)}
        title={selectedSuspended ? "Restore Account" : "Suspend Account"}
        onClose={() => setSuspendDialogOpen(false)}
        maxWidth={440}
      >
        <form onSubmit={(e) => void handleSuspendSubmit(e)} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          <FormError message={suspendError} />
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: "var(--text-sm)" }}>
            Target: <strong style={{ color: "var(--text-heading)" }}>{selected?.email}</strong>
          </p>
          {!selectedSuspended && (
            <FormField label="Duration (hours, 0 = indefinite)" htmlFor="suspend-duration">
              <TextInput
                id="suspend-duration"
                type="number"
                min={0}
                max={8760}
                value={suspendDuration}
                onChange={(e) => setSuspendDuration(e.target.value)}
              />
            </FormField>
          )}
          <FormField label="Reason (saved to activity history)" htmlFor="suspend-reason" required>
            <Textarea
              id="suspend-reason"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Document justification..."
            />
          </FormField>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
            <Button onClick={() => setSuspendDialogOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant={selectedSuspended ? "primary" : "danger"} loading={busy}>
              {selectedSuspended ? "Restore Account" : "Suspend Account"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
