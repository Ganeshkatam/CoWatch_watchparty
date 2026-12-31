import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { Modal, PaginationBar, StatusBadge } from "../components/Ui";
import type { AccountEntitlementRow, PaginatedResponse, SubscriptionPlanRow } from "../types";

export const SubscriptionsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("subscriptions:write");

  const [plans, setPlans] = useState<SubscriptionPlanRow[]>([]);
  const [accounts, setAccounts] = useState<AccountEntitlementRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<AccountEntitlementRow | null>(null);
  const [planId, setPlanId] = useState("free");
  const [enabled, setEnabled] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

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
    void load(1);
  }, [load]);

  const saveAccount = async () => {
    if (!editing || reason.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/subscriptions/accounts/${editing.account_id}`, {
        method: "PATCH",
        body: { plan_id: planId, enabled, reason: reason.trim() },
      });
      setNotice(`Updated entitlement for ${editing.email || editing.account_id}.`);
      setEditing(null);
      await load(pagination.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update entitlement");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Subscriptions & Entitlements</h1>
          <p className="page-subtitle">Database-backed plans and account room quotas (no payment gateway connected)</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load(pagination.page)} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        {plans.map((p) => (
          <div className="card" key={p.id}>
            <div className="row-gap" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 16 }}>{p.display_name}</div>
              <div className="row-gap">
                {p.is_default && <span className="badge badge-info">Default</span>}
                <StatusBadge value={p.is_active ? "active" : "disabled"} />
              </div>
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 12 }}>
              {p.description || p.id}
            </div>
            <div className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {p.max_total_rooms} total · {p.max_watch_rooms} watch · {p.max_permanent_rooms} permanent ·{" "}
              {p.max_participant_capacity} max users · {p.max_room_duration_hours}h · <strong>{p.account_count} accounts</strong>
            </div>
          </div>
        ))}
      </div>

      <div className="table-wrap">
        {loading ? (
          <div className="empty-state">Loading account entitlements...</div>
        ) : accounts.length === 0 ? (
          <div className="empty-state">No account entitlements found.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Plan</th>
                <th>Usage (Total / Watch / Perm)</th>
                <th>Status</th>
                {canWrite && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.account_id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{a.display_name || a.username || a.email}</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{a.email}</div>
                  </td>
                  <td><span className="badge badge-accent">{a.plan_id}</span></td>
                  <td className="mono">
                    {a.usage_total_rooms} / {a.usage_watch_rooms} / {a.usage_permanent_rooms}
                  </td>
                  <td><StatusBadge value={a.enabled ? "enabled" : "disabled"} /></td>
                  {canWrite && (
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setEditing(a);
                          setPlanId(a.plan_id);
                          setEnabled(a.enabled);
                          setReason("");
                        }}
                      >
                        Manage
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <PaginationBar pagination={pagination} onPageChange={(p) => void load(p)} />
      </div>

      {editing && (
        <Modal title="Update Account Entitlement" onClose={() => setEditing(null)}>
          <p style={{ marginTop: 0, color: "var(--text-secondary)", fontSize: 13 }}>
            Account: <strong>{editing.email || editing.account_id}</strong>
          </p>
          <div className="field">
            <label>Plan</label>
            <select className="select" value={planId} onChange={(e) => setPlanId(e.target.value)}>
              {plans.filter((p) => p.is_active).map((p) => (
                <option key={p.id} value={p.id}>{p.display_name} ({p.id})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} style={{ marginRight: 8 }} />
              Room creation enabled
            </label>
          </div>
          <div className="field">
            <label>Reason (recorded in immutable audit log)</label>
            <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || reason.trim().length < 3} onClick={() => void saveAccount()}>
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
};
