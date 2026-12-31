import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { Modal, PaginationBar, StatusBadge } from "../components/Ui";
import type { AdminUserRow, PaginatedResponse } from "../types";

export const UsersPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("users:write");

  const [items, setItems] = useState<AdminUserRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [search, setSearch] = useState("");
  const [verifiedFilter, setVerifiedFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [selected, setSelected] = useState<AdminUserRow | null>(null);
  const [actionType, setActionType] = useState<"access" | "suspend" | null>(null);
  const [reason, setReason] = useState("");
  const [durationHours, setDurationHours] = useState("24");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: "20" });
    if (search.trim()) params.set("q", search.trim());
    if (verifiedFilter) params.set("verified", verifiedFilter);
    try {
      const res = await adminFetch<PaginatedResponse<AdminUserRow>>(`/api/admin/users?${params}`);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, [search, verifiedFilter]);

  useEffect(() => {
    void load(1);
  }, [load]);

  const submitAction = async () => {
    if (!selected || !actionType || reason.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      if (actionType === "access") {
        await adminFetch(`/api/admin/users/${selected.id}/access`, {
          method: "PATCH",
          body: { enabled: !selected.rooms_enabled, reason: reason.trim() },
        });
        setFeedback(`Updated room access for ${selected.email}.`);
      } else {
        const isSuspended = Boolean(selected.banned_until && new Date(selected.banned_until) > new Date());
        await adminFetch(`/api/admin/users/${selected.id}/suspension`, {
          method: "POST",
          body: {
            suspended: !isSuspended,
            reason: reason.trim(),
            ...(isSuspended ? {} : { durationHours: Number(durationHours) || 0 }),
          },
        });
        setFeedback(isSuspended ? `Unsuspended ${selected.email}.` : `Suspended ${selected.email}.`);
      }
      setSelected(null);
      setActionType(null);
      setReason("");
      await load(pagination.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">User Management</h1>
          <p className="page-subtitle">Search accounts, inspect verification status, and manage restrictions</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load(pagination.page)} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {feedback && <div className="alert alert-success">{feedback}</div>}

      <div className="toolbar">
        <input
          className="input"
          placeholder="Search email, username, display name, or UUID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: 280 }}
        />
        <select className="select" value={verifiedFilter} onChange={(e) => setVerifiedFilter(e.target.value)}>
          <option value="">All verification states</option>
          <option value="true">Verified only</option>
          <option value="false">Unverified only</option>
        </select>
      </div>

      <div className="table-wrap">
        {loading ? (
          <div className="empty-state">Loading users...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">No users matched your filter.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Verification</th>
                <th>Plan / Rooms</th>
                <th>Status</th>
                <th>Joined</th>
                {canWrite && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((u) => {
                const isSuspended = Boolean(u.banned_until && new Date(u.banned_until) > new Date());
                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{u.display_name || u.username || u.email}</div>
                      <div style={{ color: "var(--text-muted)", fontSize: 12 }}>{u.email}</div>
                      {u.admin_role && <span className="badge badge-accent" style={{ marginTop: 4 }}>{u.admin_role}</span>}
                    </td>
                    <td><StatusBadge value={u.email_confirmed_at ? "verified" : "pending"} /></td>
                    <td className="mono">{u.plan_id || "none"} · {u.total_rooms} rooms</td>
                    <td>
                      <div className="row-gap">
                        <StatusBadge value={u.rooms_enabled ? "enabled" : "disabled"} />
                        {isSuspended && <StatusBadge value="suspended" />}
                      </div>
                    </td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(u.created_at)}</td>
                    {canWrite && (
                      <td>
                        <div className="row-gap">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => { setSelected(u); setActionType("access"); setReason(""); }}
                          >
                            {u.rooms_enabled ? "Disable Rooms" : "Enable Rooms"}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${isSuspended ? "" : "btn-danger"}`}
                            onClick={() => { setSelected(u); setActionType("suspend"); setReason(""); }}
                          >
                            {isSuspended ? "Unsuspend" : "Suspend"}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <PaginationBar pagination={pagination} onPageChange={(p) => void load(p)} />
      </div>

      {selected && actionType && (
        <Modal
          title={
            actionType === "access"
              ? `${selected.rooms_enabled ? "Disable" : "Enable"} Room Access`
              : `${selected.banned_until && new Date(selected.banned_until) > new Date() ? "Unsuspend" : "Suspend"} Account`
          }
          onClose={() => { setSelected(null); setActionType(null); }}
        >
          <p style={{ marginTop: 0, color: "var(--text-secondary)", fontSize: 13 }}>
            Target: <strong>{selected.email}</strong>
          </p>
          {actionType === "suspend" && !(selected.banned_until && new Date(selected.banned_until) > new Date()) && (
            <div className="field">
              <label>Duration (hours, 0 = indefinite)</label>
              <input
                className="input"
                type="number"
                min={0}
                max={8760}
                value={durationHours}
                onChange={(e) => setDurationHours(e.target.value)}
              />
            </div>
          )}
          <div className="field">
            <label>Reason (recorded in immutable audit log)</label>
            <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Provide justification..." />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => { setSelected(null); setActionType(null); }}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || reason.trim().length < 3}
              onClick={() => void submitAction()}
            >
              {busy ? "Applying..." : "Confirm"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
};
