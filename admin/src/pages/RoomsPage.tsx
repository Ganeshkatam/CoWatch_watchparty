import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { Modal, PaginationBar, StatusBadge } from "../components/Ui";
import type { AdminRoomRow, PaginatedResponse } from "../types";

export const RoomsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canModerate = hasPermission("rooms:moderate");

  const [items, setItems] = useState<AdminRoomRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [target, setTarget] = useState<AdminRoomRow | null>(null);
  const [action, setAction] = useState<"end" | "chat" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: "20" });
    if (statusFilter) params.set("status", statusFilter);
    if (search.trim()) params.set("q", search.trim());
    try {
      const res = await adminFetch<PaginatedResponse<AdminRoomRow>>(`/api/admin/rooms?${params}`);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load rooms");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void load(1);
  }, [load]);

  const submitAction = async () => {
    if (!target || !action || reason.trim().length < 3) return;
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      if (action === "end") {
        await adminFetch(`/api/admin/rooms/${target.roomId}/end`, {
          method: "POST",
          body: { reason: reason.trim() },
        });
        setFeedback(`Ended room "${target.roomTitle || target.roomId}".`);
      } else {
        await adminFetch(`/api/admin/rooms/${target.roomId}/chat`, {
          method: "PATCH",
          body: { isChatDisabled: !target.isChatDisabled, reason: reason.trim() },
        });
        setFeedback(`Updated chat setting for "${target.roomTitle || target.roomId}".`);
      }
      setTarget(null);
      setAction(null);
      setReason("");
      await load(pagination.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Room action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Room Management</h1>
          <p className="page-subtitle">Inspect live rooms, owners, participant capacity, and moderation controls</p>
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
          placeholder="Search title, UUID, or joining ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: 260 }}
        />
        <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="scheduled">Scheduled</option>
          <option value="ended">Ended</option>
          <option value="expired">Expired</option>
        </select>
      </div>

      <div className="table-wrap">
        {loading ? (
          <div className="empty-state">Loading rooms...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">No rooms matched your filter.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Room</th>
                <th>Owner</th>
                <th>Status</th>
                <th>Participants</th>
                <th>Policy</th>
                <th>Updated</th>
                {canModerate && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.roomId}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.roomTitle || "Untitled Room"}</div>
                    <div className="mono" style={{ color: "var(--text-muted)", fontSize: 11 }}>
                      {r.joining_id || r.roomId}
                    </div>
                  </td>
                  <td>{r.owner_display_name || r.owner_username || r.owner_id.slice(0, 8)}</td>
                  <td>
                    <div className="row-gap">
                      <StatusBadge value={r.status} />
                      {r.isPermanent && <span className="badge">Permanent</span>}
                    </div>
                  </td>
                  <td className="mono">{r.liveParticipants} / {r.max_participants}</td>
                  <td>
                    <span className="badge">{r.access_policy}</span>
                    {r.isChatDisabled && <span className="badge badge-warning" style={{ marginLeft: 4 }}>Chat off</span>}
                  </td>
                  <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(r.lastUpdateTime || r.creationTime)}</td>
                  {canModerate && (
                    <td>
                      <div className="row-gap">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => { setTarget(r); setAction("chat"); setReason(""); }}
                        >
                          {r.isChatDisabled ? "Enable Chat" : "Disable Chat"}
                        </button>
                        {(r.status === "active" || r.status === "scheduled") && (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => { setTarget(r); setAction("end"); setReason(""); }}
                          >
                            End Room
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <PaginationBar pagination={pagination} onPageChange={(p) => void load(p)} />
      </div>

      {target && action && (
        <Modal
          title={action === "end" ? "End Active Room" : `${target.isChatDisabled ? "Enable" : "Disable"} Room Chat`}
          onClose={() => { setTarget(null); setAction(null); }}
        >
          <p style={{ marginTop: 0, color: "var(--text-secondary)", fontSize: 13 }}>
            Room: <strong>{target.roomTitle || target.roomId}</strong>
          </p>
          <div className="field">
            <label>Reason (recorded in immutable audit log)</label>
            <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Provide moderation reason..." />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => { setTarget(null); setAction(null); }}>
              Cancel
            </button>
            <button
              type="button"
              className={`btn ${action === "end" ? "btn-danger" : "btn-primary"}`}
              disabled={busy || reason.trim().length < 3}
              onClick={() => void submitAction()}
            >
              {busy ? "Processing..." : "Confirm"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
};
