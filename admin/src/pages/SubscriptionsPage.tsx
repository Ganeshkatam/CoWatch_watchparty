import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Check,
  ChevronRight,
  CreditCard,
  Crown,
  Edit3,
  Layers,
  Plus,
  RefreshCw,
  Sliders,
  Users,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, Pagination, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import {
  ChartContainer,
  computeSharePct,
  DataTable,
  EmptyState,
  FilterDropdown,
  MetricCard,
  SearchInput,
  StatusBadge,
  TableToolbar,
  type ColumnDef,
} from "../components/data-display";
import { ErrorState, Modal, Skeleton, useToast } from "../components/feedback";
import { Checkbox, FormActions, FormField, Select, Textarea, TextInput } from "../components/forms";
import type {
  AccountEntitlementRow,
  PaginatedResponse,
  SubscriptionPlanRow,
  SubscriptionsSummaryData,
} from "../types";

type SubTab = "overview" | "plans" | "subscribers" | "entitlements";
const VALID_TABS = new Set<SubTab>(["overview", "plans", "subscribers", "entitlements"]);

function formatShortDay(isoDay: string): string {
  const parts = isoDay.split("-");
  if (parts.length !== 3) return isoDay;
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

const MiniAreaChart: React.FC<{ points: Array<{ day: string; count: number }> }> = ({ points }) => {
  const gradId = useId().replace(/:/g, "");
  if (points.length === 0) {
    return <EmptyState title="No recent account data" description="New assignments will appear here." />;
  }
  let running = 0;
  const series = points.map((p) => {
    running += p.count;
    return { day: p.day, count: running };
  });
  const maxVal = Math.max(1, ...series.map((p) => p.count));
  const w = 520;
  const h = 160;
  const padL = 28;
  const padR = 10;
  const padT = 12;
  const padB = 10;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const baseY = padT + plotH;
  const coords = series.map((pt, i) => ({
    x: series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW,
    y: baseY - (pt.count / maxVal) * plotH,
  }));
  let d = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const mx = (coords[i].x + coords[i + 1].x) / 2;
    d += ` C ${mx.toFixed(2)} ${coords[i].y.toFixed(2)}, ${mx.toFixed(2)} ${coords[i + 1].y.toFixed(2)}, ${coords[i + 1].x.toFixed(2)} ${coords[i + 1].y.toFixed(2)}`;
  }
  const area = `${d} L ${coords[coords.length - 1].x.toFixed(2)} ${baseY} L ${coords[0].x.toFixed(2)} ${baseY} Z`;

  return (
    <div className="cw-analytics-chart-wrap">
      <svg className="cw-analytics-svg" viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand-primary)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--brand-primary)" stopOpacity="0.02" />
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
        <path d={area} fill={`url(#${gradId})`} />
        <path d={d} fill="none" stroke="var(--brand-primary)" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      <div className="cw-analytics-axis">
        <span>{formatShortDay(points[0].day)}</span>
        <span className="cw-tabular">{running} added in window</span>
        <span>{formatShortDay(points[points.length - 1].day)}</span>
      </div>
    </div>
  );
};

const PlanDonut: React.FC<{ rows: SubscriptionsSummaryData["distribution"] }> = ({ rows }) => {
  const total = rows.reduce((s, r) => s + r.accountCount, 0);
  if (rows.length === 0 || total === 0) {
    return <EmptyState title="No assigned accounts" description="Plan distribution will appear once accounts exist." />;
  }
  const palette = ["var(--brand-primary)", "var(--viz-amber)", "var(--viz-teal)", "var(--viz-pink)"];
  const r = 46;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="cw-analytics-donut-wrap">
      <svg width="124" height="124" viewBox="0 0 124 124" role="img" aria-label={`Plan distribution: ${total} accounts`}>
        <circle cx="62" cy="62" r={r} fill="none" stroke="var(--bg-elevated)" strokeWidth="14" />
        {rows.map((item, idx) => {
          const frac = item.accountCount / total;
          const dash = frac * circumference;
          const seg = (
            <circle
              key={item.planId}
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
        <text x="62" y="58" textAnchor="middle" fontSize="20" fontWeight="700" fill="var(--text-heading)">
          {total}
        </text>
        <text x="62" y="74" textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">
          ACCOUNTS
        </text>
      </svg>

      <div style={{ flex: 1, minWidth: 130, display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
        {rows.map((item, idx) => {
          const pct = computeSharePct(item.accountCount, total) ?? 0;
          return (
            <div key={item.planId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "var(--text-sm)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--text-primary)" }}>
                <span style={{ width: 9, height: 9, borderRadius: "var(--radius-pill)", background: palette[idx % palette.length] }} />
                {item.displayName}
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

interface PlanFormState {
  id: string;
  display_name: string;
  description: string;
  max_total_rooms: string;
  max_watch_rooms: string;
  max_permanent_rooms: string;
  max_participant_capacity: string;
  max_room_duration_hours: string;
  is_active: boolean;
}

const EMPTY_PLAN_FORM: PlanFormState = {
  id: "",
  display_name: "",
  description: "",
  max_total_rooms: "10",
  max_watch_rooms: "5",
  max_permanent_rooms: "3",
  max_participant_capacity: "10",
  max_room_duration_hours: "8",
  is_active: true,
};

function hasCustomOverride(a: AccountEntitlementRow): boolean {
  return (
    a.override_total_rooms !== null ||
    a.override_watch_rooms !== null ||
    a.override_permanent_rooms !== null ||
    a.override_participant_capacity !== null ||
    a.override_room_duration_hours !== null
  );
}

export const SubscriptionsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("subscriptions:write");
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") || "overview";
  const tab: SubTab = VALID_TABS.has(rawTab as SubTab) ? (rawTab as SubTab) : "overview";
  const rawPage = Number(searchParams.get("page"));
  const activePage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const planFilter = searchParams.get("plan") || "";
  const searchQuery = searchParams.get("q") || "";
  const editAccountId = searchParams.get("edit") || "";

  const updateParams = useCallback(
    (patch: Record<string, string | null>, replace = true) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v) next.delete(k);
        else next.set(k, v);
      }
      setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams],
  );

  const [summary, setSummary] = useState<SubscriptionsSummaryData | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlanRow[]>([]);
  const [accounts, setAccounts] = useState<AccountEntitlementRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlanRow | null>(null);
  const [planForm, setPlanForm] = useState<PlanFormState>(EMPTY_PLAN_FORM);
  const [planBusy, setPlanBusy] = useState(false);

  const editing = useMemo(
    () => (canWrite && editAccountId ? accounts.find((a) => a.account_id === editAccountId) ?? null : null),
    [canWrite, editAccountId, accounts],
  );
  const [acctPlanId, setAcctPlanId] = useState("free");
  const [acctEnabled, setAcctEnabled] = useState(true);
  const [ovTotal, setOvTotal] = useState("");
  const [ovWatch, setOvWatch] = useState("");
  const [ovPerm, setOvPerm] = useState("");
  const [ovCap, setOvCap] = useState("");
  const [ovDur, setOvDur] = useState("");
  const [reason, setReason] = useState("");
  const [acctBusy, setAcctBusy] = useState(false);

  useEffect(() => {
    if (!editing) return;
    setAcctPlanId(editing.plan_id);
    setAcctEnabled(editing.enabled);
    setOvTotal(editing.override_total_rooms !== null ? String(editing.override_total_rooms) : "");
    setOvWatch(editing.override_watch_rooms !== null ? String(editing.override_watch_rooms) : "");
    setOvPerm(editing.override_permanent_rooms !== null ? String(editing.override_permanent_rooms) : "");
    setOvCap(editing.override_participant_capacity !== null ? String(editing.override_participant_capacity) : "");
    setOvDur(editing.override_room_duration_hours !== null ? String(editing.override_room_duration_hours) : "");
    setReason("");
  }, [editing]);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: tab });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const accParams = new URLSearchParams({ page: String(activePage), limit: "20" });
      if (planFilter) accParams.set("planId", planFilter);
      if (searchQuery.trim()) accParams.set("q", searchQuery.trim());
      if (tab === "entitlements") accParams.set("overrides", "true");

      const [sumRes, plansRes, accRes] = await Promise.all([
        adminFetch<SubscriptionsSummaryData>("/api/admin/subscriptions/summary?days=30"),
        adminFetch<{ plans: SubscriptionPlanRow[] }>("/api/admin/subscriptions/plans"),
        adminFetch<PaginatedResponse<AccountEntitlementRow>>(`/api/admin/subscriptions/accounts?${accParams}`),
      ]);
      setSummary(sumRes);
      setPlans(plansRes.plans);
      setAccounts(accRes.items);
      setPagination(accRes.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load subscriptions");
    } finally {
      setLoading(false);
    }
  }, [activePage, planFilter, searchQuery, tab]);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["subscriptions", "users"], () => {
    void load();
  });

  const openCreatePlan = () => {
    setEditingPlan(null);
    setPlanForm(EMPTY_PLAN_FORM);
    setPlanModalOpen(true);
  };

  const openEditPlan = (plan: SubscriptionPlanRow) => {
    setEditingPlan(plan);
    setPlanForm({
      id: plan.id,
      display_name: plan.display_name,
      description: plan.description || "",
      max_total_rooms: String(plan.max_total_rooms),
      max_watch_rooms: String(plan.max_watch_rooms),
      max_permanent_rooms: String(plan.max_permanent_rooms),
      max_participant_capacity: String(plan.max_participant_capacity),
      max_room_duration_hours: String(plan.max_room_duration_hours),
      is_active: plan.is_active,
    });
    setPlanModalOpen(true);
  };

  const savePlan = async () => {
    setPlanBusy(true);
    try {
      const payload = {
        display_name: planForm.display_name.trim(),
        description: planForm.description.trim() || null,
        max_total_rooms: Number(planForm.max_total_rooms),
        max_watch_rooms: Number(planForm.max_watch_rooms),
        max_permanent_rooms: Number(planForm.max_permanent_rooms),
        max_participant_capacity: Number(planForm.max_participant_capacity),
        max_room_duration_hours: Number(planForm.max_room_duration_hours),
        is_active: planForm.is_active,
      };
      if (editingPlan) {
        await adminFetch(`/api/admin/subscriptions/plans/${encodeURIComponent(editingPlan.id)}`, {
          method: "PATCH",
          body: payload,
        });
        push(`Updated ${payload.display_name} plan.`, "success");
      } else {
        await adminFetch("/api/admin/subscriptions/plans", {
          method: "POST",
          body: { id: planForm.id.trim().toLowerCase(), ...payload },
        });
        push(`Created ${payload.display_name} plan.`, "success");
      }
      setPlanModalOpen(false);
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to save plan", "danger");
    } finally {
      setPlanBusy(false);
    }
  };

  const saveAccount = async () => {
    if (!editing || reason.trim().length < 3) return;
    setAcctBusy(true);
    try {
      const parseOv = (v: string) => (v.trim() === "" ? null : Number(v));
      await adminFetch(`/api/admin/subscriptions/accounts/${editing.account_id}`, {
        method: "PATCH",
        body: {
          plan_id: acctPlanId,
          enabled: acctEnabled,
          reason: reason.trim(),
          override_total_rooms: parseOv(ovTotal),
          override_watch_rooms: parseOv(ovWatch),
          override_permanent_rooms: parseOv(ovPerm),
          override_participant_capacity: parseOv(ovCap),
          override_room_duration_hours: parseOv(ovDur),
        },
      });
      push(`Updated access for ${editing.display_name || editing.email || "account"}.`, "success");
      updateParams({ edit: null }, false);
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to update account access", "danger");
    } finally {
      setAcctBusy(false);
    }
  };

  const planOptions = useMemo(
    () => plans.map((p) => ({ value: p.id, label: p.display_name })),
    [plans],
  );

  const columns = useMemo<ColumnDef<AccountEntitlementRow>[]>(() => {
    const cols: ColumnDef<AccountEntitlementRow>[] = [
      {
        key: "account",
        header: "Member",
        render: (a) => (
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
              {a.display_name || a.username || a.email || "Member"}
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{a.email || "—"}</div>
          </div>
        ),
      },
      {
        key: "plan",
        header: "Plan",
        render: (a) => (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <StatusBadge value={a.plan_display_name || a.plan_id} tone="brand" />
            {hasCustomOverride(a) && <StatusBadge value="Custom" tone="warning" />}
          </div>
        ),
      },
      {
        key: "usage",
        header: "Rooms Used",
        render: (a) => (
          <span className="cw-tabular" style={{ fontSize: "var(--text-sm)", color: "var(--text-primary)" }}>
            {a.usage_total_rooms} total · {a.usage_watch_rooms} watch · {a.usage_permanent_rooms} saved
          </span>
        ),
      },
      {
        key: "status",
        header: "Access",
        render: (a) => <StatusBadge value={a.enabled ? "active" : "disabled"} label={a.enabled ? "Active" : "Disabled"} />,
      },
      {
        key: "updated",
        header: "Updated",
        render: (a) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(a.updated_at)}</span>,
      },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (a) => (
          <Button size="sm" variant="secondary" onClick={() => updateParams({ edit: a.account_id }, false)}>
            Manage
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite, updateParams]);

  const totalDistRooms = useMemo(
    () => (summary?.distribution ?? []).reduce((s, d) => s + d.roomsUsed, 0),
    [summary?.distribution],
  );

  return (
    <div>
      <PageHeader
        title="Subscriptions"
        subtitle="Manage plans, room limits, and account access."
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Subscriptions" }]} />}
        actions={
          <>
            <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
            {canWrite && (
              <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={openCreatePlan}>
                Create New Plan
              </Button>
            )}
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <Tabs<SubTab>
          ariaLabel="Subscription sections"
          value={tab}
          onChange={(next) => updateParams({ tab: next === "overview" ? null : next, page: "1", edit: null }, false)}
          options={[
            { value: "overview", label: "Overview", icon: <Layers size={14} /> },
            { value: "plans", label: "Plans", icon: <Crown size={14} />, count: summary?.plans.total ?? plans.length },
            { value: "subscribers", label: "Subscribers", icon: <Users size={14} />, count: summary?.accounts.total ?? 0 },
            { value: "entitlements", label: "Custom Limits", icon: <Sliders size={14} />, count: summary?.accounts.withOverrides ?? 0 },
          ]}
        />

        {tab === "overview" && (
          <>
            <div className="cw-kpi-strip-5">
              <MetricCard
                label="Total Accounts"
                value={summary?.accounts.total ?? 0}
                meta="Assigned to a plan"
                loading={loading && !summary}
              />
              <MetricCard
                label="Active Access"
                value={summary?.accounts.enabled ?? 0}
                loading={loading && !summary}
                trend={
                  summary
                    ? { pct: computeSharePct(summary.accounts.enabled, summary.accounts.total), label: "of accounts", isShare: true }
                    : undefined
                }
              />
              <MetricCard
                label="Disabled Access"
                value={summary?.accounts.disabled ?? 0}
                meta="Room creation paused"
                loading={loading && !summary}
              />
              <MetricCard
                label="Custom Limits"
                value={summary?.accounts.withOverrides ?? 0}
                meta="Accounts with overrides"
                loading={loading && !summary}
              />
              <MetricCard
                label="Active Plans"
                value={summary?.plans.active ?? 0}
                meta={`${summary?.plans.total ?? 0} total plans`}
                loading={loading && !summary}
              />
            </div>

            <div className="cw-grid-1-5-1">
              <ChartContainer title="Account Growth" subtitle="Cumulative plan assignments (last 30 days)">
                {loading && !summary ? <Skeleton height={180} /> : <MiniAreaChart points={summary?.dailySignups ?? []} />}
              </ChartContainer>

              <ChartContainer title="Plan Distribution" subtitle="Accounts per active plan">
                {loading && !summary ? <Skeleton height={150} /> : <PlanDonut rows={summary?.distribution ?? []} />}
              </ChartContainer>

              <ChartContainer title="Rooms Used by Plan" subtitle="Total rooms created per plan tier">
                {loading && !summary ? (
                  <Skeleton height={150} />
                ) : (summary?.distribution.length ?? 0) === 0 ? (
                  <EmptyState title="No room usage yet" description="Usage will appear once members create rooms." />
                ) : (
                  <div className="cw-analytics-bars">
                    {(summary?.distribution ?? []).map((d) => {
                      const pct = computeSharePct(d.roomsUsed, totalDistRooms) ?? 0;
                      return (
                        <div key={d.planId} className="cw-analytics-bar-row">
                          <div className="cw-analytics-bar-head">
                            <span className="cw-analytics-bar-label">{d.displayName}</span>
                            <span className="cw-analytics-bar-val cw-tabular">
                              {d.roomsUsed} <span className="cw-analytics-bar-pct">{pct.toFixed(0)}%</span>
                            </span>
                          </div>
                          <div className="cw-analytics-bar-track">
                            <div className="cw-analytics-bar-fill" style={{ width: `${Math.max(pct, d.roomsUsed > 0 ? 4 : 0)}%`, background: "var(--brand-primary)" }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </ChartContainer>
            </div>

            <div className="cw-grid-3">
              <ChartContainer
                title="Recent Assignments"
                subtitle="Latest updated member entitlements"
                actions={
                  <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => updateParams({ tab: "subscribers", page: "1" }, false)}>
                    View All
                  </Button>
                }
              >
                {(summary?.recentAssignments.length ?? 0) === 0 ? (
                  <EmptyState title="No assignments yet" description="Recent updates will appear here." />
                ) : (
                  <div className="cw-activity-list">
                    {(summary?.recentAssignments ?? []).map((r) => (
                      <div key={r.account_id} className="cw-activity-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {r.display_name || r.username || r.email || "Member"}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(r.updated_at)}</div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                          <StatusBadge value={r.plan_display_name || r.plan_id} tone="brand" />
                          <StatusBadge value={r.enabled ? "active" : "disabled"} label={r.enabled ? "Active" : "Paused"} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </ChartContainer>

              <ChartContainer title="Plan Summary" subtitle="Accounts and room usage by tier">
                <div className="cw-service-list">
                  {(summary?.distribution ?? []).map((d) => (
                    <div key={d.planId} className="cw-service-row">
                      <div>
                        <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{d.displayName}</div>
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                          {d.accountCount} accounts · {d.roomsUsed} rooms
                        </div>
                      </div>
                      <StatusBadge value={d.isActive ? "active" : "inactive"} label={d.isActive ? "Active" : "Inactive"} />
                    </div>
                  ))}
                </div>
              </ChartContainer>

              <ChartContainer title="Quick Actions" subtitle="Common plan and access tasks">
                <div className="cw-quick-actions">
                  {canWrite && (
                    <button type="button" className="cw-quick-action" onClick={openCreatePlan}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <Plus size={15} /> Create New Plan
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  )}
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ tab: "plans" }, false)}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <Crown size={15} /> Compare & Edit Plans
                    </span>
                    <ChevronRight size={15} />
                  </button>
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ tab: "subscribers", page: "1" }, false)}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <Users size={15} /> Browse Subscribers
                    </span>
                    <ChevronRight size={15} />
                  </button>
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ tab: "entitlements", page: "1" }, false)}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <Sliders size={15} /> View Custom Limits
                    </span>
                    <ChevronRight size={15} />
                  </button>
                </div>
              </ChartContainer>
            </div>
          </>
        )}

        {tab === "plans" && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "var(--space-3)" }}>
              <MetricCard label="Total Plans" value={summary?.plans.total ?? plans.length} loading={loading && !summary} />
              <MetricCard label="Active Plans" value={summary?.plans.active ?? 0} loading={loading && !summary} />
              <MetricCard label="Inactive Plans" value={summary?.plans.inactive ?? 0} loading={loading && !summary} />
              <MetricCard label="Custom Limits" value={summary?.accounts.withOverrides ?? 0} loading={loading && !summary} />
            </div>

            <div className="cw-grid-2-1" style={{ alignItems: "start" }}>
              <div className="cw-plan-grid">
                {loading && plans.length === 0 ? (
                  <>
                    <Skeleton height={280} />
                    <Skeleton height={280} />
                  </>
                ) : (
                  plans.map((p) => (
                    <div key={p.id} className={`cw-plan-card ${!p.is_default && p.is_active ? "is-featured" : ""}`}>
                      <div className="cw-plan-card-head">
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <span className="cw-plan-icon" aria-hidden="true">
                            <Crown size={17} />
                          </span>
                          <div>
                            <div style={{ fontWeight: "var(--weight-bold)", fontSize: "var(--text-lg)", color: "var(--text-heading)" }}>
                              {p.display_name}
                            </div>
                            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                              {p.account_count} {p.account_count === 1 ? "account" : "accounts"}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {p.is_default && <StatusBadge value="Default" tone="info" />}
                          <StatusBadge value={p.is_active ? "active" : "inactive"} label={p.is_active ? "Active" : "Inactive"} />
                        </div>
                      </div>

                      <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                        {p.description || "Standard room creation and hosting allowance."}
                      </p>

                      <ul className="cw-plan-features">
                        <li><Check size={14} color="var(--status-success-fg)" /> Up to <strong>{p.max_total_rooms}</strong> total rooms</li>
                        <li><Check size={14} color="var(--status-success-fg)" /> Up to <strong>{p.max_watch_rooms}</strong> active watch rooms</li>
                        <li><Check size={14} color="var(--status-success-fg)" /> Up to <strong>{p.max_permanent_rooms}</strong> saved permanent rooms</li>
                        <li><Check size={14} color="var(--status-success-fg)" /> Up to <strong>{p.max_participant_capacity}</strong> people per room</li>
                        <li><Check size={14} color="var(--status-success-fg)" /> Up to <strong>{p.max_room_duration_hours}h</strong> room duration</li>
                      </ul>

                      <div className="cw-plan-card-foot">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => updateParams({ tab: "subscribers", plan: p.id, page: "1" }, false)}
                        >
                          View members
                        </Button>
                        {canWrite && (
                          <Button size="sm" variant="secondary" leftIcon={<Edit3 size={13} />} onClick={() => openEditPlan(p)}>
                            Edit Plan
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <ChartContainer title="Plan Usage" subtitle="Accounts and rooms per tier">
                  <div className="cw-service-list">
                    {(summary?.distribution ?? []).map((d) => (
                      <div key={d.planId} className="cw-service-row">
                        <span style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>{d.displayName}</span>
                        <span className="cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>
                          {d.accountCount} members · {d.roomsUsed} rooms
                        </span>
                      </div>
                    ))}
                  </div>
                </ChartContainer>

                <ChartContainer title="Plan Distribution">
                  {loading && !summary ? <Skeleton height={150} /> : <PlanDonut rows={summary?.distribution ?? []} />}
                </ChartContainer>
              </div>
            </div>
          </>
        )}

        {(tab === "subscribers" || tab === "entitlements") && (
          <DataTable
            ariaLabel="Account entitlements"
            columns={columns}
            rows={accounts}
            rowKey={(a) => a.account_id}
            loading={loading}
            toolbar={
              <TableToolbar
                left={
                  <>
                    <SearchInput
                      value={searchQuery}
                      onChange={(next) => updateParams({ q: next || null, page: "1" }, true)}
                      placeholder="Search by member name or email..."
                      ariaLabel="Search members"
                    />
                    <FilterDropdown
                      label="Plans"
                      value={planFilter}
                      options={planOptions}
                      onChange={(next) => updateParams({ plan: next || null, page: "1" }, true)}
                    />
                  </>
                }
                hasActiveFilters={Boolean(planFilter || searchQuery)}
                onClearFilters={() => updateParams({ plan: null, q: null, page: "1" }, true)}
              />
            }
            empty={
              <EmptyState
                icon={<CreditCard size={20} />}
                title={tab === "entitlements" ? "No custom limits set" : "No accounts found"}
                description={
                  tab === "entitlements"
                    ? "Accounts with custom room limits will appear here once configured."
                    : "Try adjusting your search or plan filter."
                }
              />
            }
            footer={
              <Pagination
                page={pagination.page}
                pageSize={pagination.limit}
                total={pagination.total}
                onPageChange={(next) => updateParams({ page: String(next) }, true)}
              />
            }
          />
        )}
      </div>

      {/* Create / Edit Plan Modal */}
      <Modal
        open={planModalOpen}
        title={editingPlan ? `Edit ${editingPlan.display_name}` : "Create New Plan"}
        onClose={() => setPlanModalOpen(false)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setPlanModalOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={planBusy}
              disabled={!editingPlan && !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(planForm.id.trim().toLowerCase())}
              onClick={() => void savePlan()}
            >
              {editingPlan ? "Save Changes" : "Create Plan"}
            </Button>
          </FormActions>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          {!editingPlan && (
            <FormField label="Plan code (lowercase, no spaces)" htmlFor="plan-code" required>
              <TextInput
                id="plan-code"
                placeholder="e.g. plus"
                value={planForm.id}
                onChange={(e) => setPlanForm((f) => ({ ...f, id: e.target.value }))}
              />
            </FormField>
          )}
          <FormField label="Plan name" htmlFor="plan-name" required>
            <TextInput
              id="plan-name"
              value={planForm.display_name}
              onChange={(e) => setPlanForm((f) => ({ ...f, display_name: e.target.value }))}
            />
          </FormField>
          <FormField label="Description" htmlFor="plan-desc">
            <Textarea
              id="plan-desc"
              rows={2}
              value={planForm.description}
              onChange={(e) => setPlanForm((f) => ({ ...f, description: e.target.value }))}
            />
          </FormField>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
            <FormField label="Total rooms" htmlFor="plan-total">
              <TextInput id="plan-total" type="number" min={0} max={500} value={planForm.max_total_rooms} onChange={(e) => setPlanForm((f) => ({ ...f, max_total_rooms: e.target.value }))} />
            </FormField>
            <FormField label="Active watch rooms" htmlFor="plan-watch">
              <TextInput id="plan-watch" type="number" min={0} max={500} value={planForm.max_watch_rooms} onChange={(e) => setPlanForm((f) => ({ ...f, max_watch_rooms: e.target.value }))} />
            </FormField>
            <FormField label="Saved permanent rooms" htmlFor="plan-perm">
              <TextInput id="plan-perm" type="number" min={0} max={500} value={planForm.max_permanent_rooms} onChange={(e) => setPlanForm((f) => ({ ...f, max_permanent_rooms: e.target.value }))} />
            </FormField>
            <FormField label="People per room" htmlFor="plan-cap">
              <TextInput id="plan-cap" type="number" min={2} max={100} value={planForm.max_participant_capacity} onChange={(e) => setPlanForm((f) => ({ ...f, max_participant_capacity: e.target.value }))} />
            </FormField>
          </div>
          <FormField label="Max room duration (hours)" htmlFor="plan-dur">
            <TextInput id="plan-dur" type="number" min={1} max={168} value={planForm.max_room_duration_hours} onChange={(e) => setPlanForm((f) => ({ ...f, max_room_duration_hours: e.target.value }))} />
          </FormField>
          {(!editingPlan || !editingPlan.is_default) && (
            <Checkbox
              id="plan-active"
              label="Plan is active and available for assignment"
              checked={planForm.is_active}
              onChange={(e) => setPlanForm((f) => ({ ...f, is_active: e.target.checked }))}
            />
          )}
        </div>
      </Modal>

      {/* Manage Account Entitlement Modal */}
      <Modal
        open={Boolean(editing)}
        title="Manage Account Access"
        onClose={() => updateParams({ edit: null }, false)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => updateParams({ edit: null }, false)}>Cancel</Button>
            <Button variant="primary" loading={acctBusy} disabled={reason.trim().length < 3} onClick={() => void saveAccount()}>
              Save Changes
            </Button>
          </FormActions>
        }
      >
        {editing && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: "var(--text-sm)" }}>
              Member: <strong>{editing.display_name || editing.email || "Account"}</strong>
            </p>
            <FormField label="Plan" htmlFor="sub-plan-select">
              <Select
                id="sub-plan-select"
                value={acctPlanId}
                options={plans.filter((p) => p.is_active).map((p) => ({ value: p.id, label: p.display_name }))}
                onChange={(e) => setAcctPlanId(e.target.value)}
              />
            </FormField>
            <Checkbox
              id="sub-enabled-checkbox"
              label="Allow room creation"
              checked={acctEnabled}
              onChange={(e) => setAcctEnabled(e.target.checked)}
            />
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", marginTop: 4 }}>
              Optional custom limits (leave blank to use the plan default):
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
              <FormField label="Total rooms" htmlFor="ov-total">
                <TextInput id="ov-total" type="number" min={0} max={500} placeholder="Plan default" value={ovTotal} onChange={(e) => setOvTotal(e.target.value)} />
              </FormField>
              <FormField label="Watch rooms" htmlFor="ov-watch">
                <TextInput id="ov-watch" type="number" min={0} max={500} placeholder="Plan default" value={ovWatch} onChange={(e) => setOvWatch(e.target.value)} />
              </FormField>
              <FormField label="Permanent rooms" htmlFor="ov-perm">
                <TextInput id="ov-perm" type="number" min={0} max={500} placeholder="Plan default" value={ovPerm} onChange={(e) => setOvPerm(e.target.value)} />
              </FormField>
              <FormField label="People per room" htmlFor="ov-cap">
                <TextInput id="ov-cap" type="number" min={2} max={100} placeholder="Plan default" value={ovCap} onChange={(e) => setOvCap(e.target.value)} />
              </FormField>
            </div>
            <FormField label="Room duration (hours)" htmlFor="ov-dur">
              <TextInput id="ov-dur" type="number" min={1} max={168} placeholder="Plan default" value={ovDur} onChange={(e) => setOvDur(e.target.value)} />
            </FormField>
            <FormField label="Reason (saved to activity history)" htmlFor="sub-reason-input" required>
              <Textarea id="sub-reason-input" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
            </FormField>
          </div>
        )}
      </Modal>
    </div>
  );
};
