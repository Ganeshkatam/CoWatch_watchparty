import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CreditCard, RefreshCw } from "lucide-react";
import { adminFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, Pagination } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { DataTable, EmptyState, StatusBadge, type ColumnDef } from "../components/data-display";
import { ErrorState, Modal, Skeleton, useToast } from "../components/feedback";
import { Checkbox, FormActions, FormField, Select, Textarea } from "../components/forms";
import type { AccountEntitlementRow, PaginatedResponse, SubscriptionPlanRow } from "../types";

export const SubscriptionsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("subscriptions:write");
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawPage = Number(searchParams.get("page"));
  const activePage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const editAccountId = searchParams.get("edit") || "";
  const setPageParam = (nextPage: number) => {
    const params = new URLSearchParams(searchParams);
    params.set("page", String(Math.max(1, nextPage)));
    params.delete("edit");
    setSearchParams(params, { replace: true });
  };
  const setEditParam = useCallback(
    (accountId: string | null) => {
      const params = new URLSearchParams(searchParams);
      if (accountId) params.set("edit", accountId);
      else params.delete("edit");
      setSearchParams(params, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const [plans, setPlans] = useState<SubscriptionPlanRow[]>([]);
  const [accounts, setAccounts] = useState<AccountEntitlementRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const editing = useMemo(
    () => (canWrite && editAccountId ? accounts.find((a) => a.account_id === editAccountId) ?? null : null),
    [canWrite, editAccountId, accounts],
  );
  const [planId, setPlanId] = useState("free");
  const [enabled, setEnabled] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) return;
    setPlanId(editing.plan_id);
    setEnabled(editing.enabled);
    setReason("");
  }, [editing?.account_id, editing?.plan_id, editing?.enabled]);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.05 });

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError(null);
    try {
      const [plansRes, accRes] = await Promise.all([
        adminFetch<{ plans: SubscriptionPlanRow[] }>("/api/admin/subscriptions/plans"),
        adminFetch<PaginatedResponse<AccountEntitlementRow>>(`/api/admin/subscriptions/accounts?page=${page}&limit=20`),
      ]);
      setPlans(plansRes.plans);
      setAccounts(accRes.items);
      setPagination(accRes.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load subscriptions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(activePage);
  }, [load, activePage]);

  const saveAccount = async () => {
    if (!editing || reason.trim().length < 3) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/subscriptions/accounts/${editing.account_id}`, {
        method: "PATCH",
        body: { plan_id: planId, enabled, reason: reason.trim() },
      });
      push(`Updated entitlement for ${editing.email || editing.account_id}.`, "success");
      setEditParam(null);
      await load(activePage);
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to update entitlement", "danger");
    } finally {
      setBusy(false);
    }
  };

  const columns = useMemo<ColumnDef<AccountEntitlementRow>[]>(() => {
    const cols: ColumnDef<AccountEntitlementRow>[] = [
      {
        key: "account",
        header: "Account",
        render: (a) => (
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
              {a.display_name || a.username || a.email}
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{a.email}</div>
          </div>
        ),
      },
      { key: "plan", header: "Plan", render: (a) => <StatusBadge value={a.plan_id} tone="brand" /> },
      {
        key: "usage",
        header: "Usage (Total / Watch / Perm)",
        render: (a) => (
          <span className="cw-mono cw-tabular">
            {a.usage_total_rooms} / {a.usage_watch_rooms} / {a.usage_permanent_rooms}
          </span>
        ),
      },
      { key: "status", header: "Status", render: (a) => <StatusBadge value={a.enabled ? "enabled" : "disabled"} /> },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        align: "right",
        render: (a) => (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setEditParam(a.account_id)}
          >
            Manage
          </Button>
        ),
      });
    }
    return cols;
  }, [canWrite, setEditParam]);

  return (
    <div>
      <PageHeader
        title="Subscriptions & Entitlements"
        subtitle="Database-backed plans and account room quotas (no payment gateway connected)"
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Subscriptions" }]} />}
        actions={
          <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load(activePage)} disabled={loading}>
            Refresh
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load(activePage)} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "var(--space-4)" }}>
          {loading && plans.length === 0 ? (
            <>
              <Skeleton height={116} />
              <Skeleton height={116} />
            </>
          ) : (
            plans.map((p) => (
              <div className="cw-card" key={p.id}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-2)" }}>
                  <div style={{ fontWeight: "var(--weight-bold)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
                    {p.display_name}
                  </div>
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    {p.is_default && <StatusBadge value="Default" tone="info" />}
                    <StatusBadge value={p.is_active ? "active" : "disabled"} />
                  </div>
                </div>
                <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", marginBottom: "var(--space-3)" }}>
                  {p.description || p.id}
                </div>
                <div className="cw-mono cw-tabular" style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)" }}>
                  {p.max_total_rooms} total · {p.max_watch_rooms} watch · {p.max_permanent_rooms} permanent ·{" "}
                  {p.max_participant_capacity} max users · {p.max_room_duration_hours}h · <strong>{p.account_count} accounts</strong>
                </div>
              </div>
            ))
          )}
        </div>

        <DataTable
          ariaLabel="Account entitlements"
          columns={columns}
          rows={accounts}
          rowKey={(a) => a.account_id}
          loading={loading}
          empty={<EmptyState icon={<CreditCard size={20} />} title="No account entitlements found" description="Account room quota records will appear here." />}
          footer={
            <Pagination
              page={pagination.page}
              pageSize={pagination.limit}
              total={pagination.total}
              onPageChange={setPageParam}
            />
          }
        />
      </div>

      <Modal
        open={Boolean(editing)}
        title="Update Account Entitlement"
        onClose={() => setEditParam(null)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setEditParam(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={reason.trim().length < 3} onClick={() => void saveAccount()}>
              Save
            </Button>
          </FormActions>
        }
      >
        {editing && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: "var(--text-sm)" }}>
              Account: <strong>{editing.email || editing.account_id}</strong>
            </p>
            <FormField label="Plan" htmlFor="sub-plan-select">
              <Select
                id="sub-plan-select"
                value={planId}
                options={plans.filter((p) => p.is_active).map((p) => ({ value: p.id, label: `${p.display_name} (${p.id})` }))}
                onChange={(e) => setPlanId(e.target.value)}
              />
            </FormField>
            <Checkbox
              id="sub-enabled-checkbox"
              label="Room creation enabled"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <FormField label="Reason (recorded in immutable audit log)" htmlFor="sub-reason-input" required>
              <Textarea id="sub-reason-input" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
            </FormField>
          </div>
        )}
      </Modal>
    </div>
  );
};
