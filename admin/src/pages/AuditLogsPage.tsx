import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { Modal, PaginationBar } from "../components/Ui";
import type { AuditLogRow, PaginatedResponse } from "../types";

export const AuditLogsPage: React.FC = () => {
  const [items, setItems] = useState<AuditLogRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 30, total: 0, totalPages: 1 });
  const [actionFilter, setActionFilter] = useState("");
  const [targetTypeFilter, setTargetTypeFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AuditLogRow | null>(null);

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: "30" });
    if (actionFilter.trim()) params.set("action", actionFilter.trim());
    if (targetTypeFilter.trim()) params.set("targetType", targetTypeFilter.trim());
    try {
      const res = await adminFetch<PaginatedResponse<AuditLogRow>>(`/api/admin/audit-logs?${params}`);
      setItems(res.items);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs");
    } finally {
      setLoading(false);
    }
  }, [actionFilter, targetTypeFilter]);

  useEffect(() => {
    void load(1);
  }, [load]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Audit Logs</h1>
          <p className="page-subtitle">Immutable, append-only record of all privileged administrative actions</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load(pagination.page)} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="toolbar">
        <input
          className="input"
          placeholder="Exact action (e.g. room.ended)"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
        />
        <input
          className="input"
          placeholder="Target type (e.g. user, room)"
          value={targetTypeFilter}
          onChange={(e) => setTargetTypeFilter(e.target.value)}
        />
      </div>

      <div className="table-wrap">
        {loading ? (
          <div className="empty-state">Loading audit logs...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">No audit entries recorded yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>Reason</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td style={{ fontSize: 12, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                    {formatDate(row.created_at)}
                  </td>
                  <td>
                    <div>{row.actor_label}</div>
                    <span className="badge badge-accent">{row.actor_role}</span>
                  </td>
                  <td className="mono">{row.action}</td>
                  <td className="mono">
                    {row.target_type}
                    {row.target_id ? `:${row.target_id.slice(0, 12)}` : ""}
                  </td>
                  <td style={{ maxWidth: 260 }}>{row.reason || "—"}</td>
                  <td>
                    <button type="button" className="btn btn-sm" onClick={() => setDetail(row)}>Inspect</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <PaginationBar pagination={pagination} onPageChange={(p) => void load(p)} />
      </div>

      {detail && (
        <Modal title={`Audit Entry: ${detail.action}`} onClose={() => setDetail(null)}>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 12 }}>
            <div><strong>Actor:</strong> {detail.actor_label} ({detail.actor_role})</div>
            <div><strong>Target:</strong> {detail.target_type} / {detail.target_id || "—"}</div>
            <div><strong>IP:</strong> {detail.ip_address || "—"}</div>
            <div><strong>Time:</strong> {formatDate(detail.created_at)}</div>
            <div><strong>Reason:</strong> {detail.reason || "—"}</div>
          </div>
          {detail.before_state && (
            <div className="field">
              <label>Before State</label>
              <pre className="json-box">{JSON.stringify(detail.before_state, null, 2)}</pre>
            </div>
          )}
          {detail.after_state && (
            <div className="field">
              <label>After State</label>
              <pre className="json-box">{JSON.stringify(detail.after_state, null, 2)}</pre>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setDetail(null)}>Close</button>
          </div>
        </Modal>
      )}
    </div>
  );
};
