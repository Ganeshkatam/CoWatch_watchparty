import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { PaginationBar, StatusBadge } from "../components/Ui";
import { ConfirmationDialog } from "../components/feedback";
import type { EmailOutboxRow, EmailSuppressionRow, PaginatedResponse } from "../types";

export const EmailsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("emails:write");

  const [tab, setTab] = useState<"outbox" | "suppressions">("outbox");
  const [statusFilter, setStatusFilter] = useState("");
  const [summary, setSummary] = useState<{ byStatus: Array<{ status: string; count: number }>; suppressionsCount: number } | null>(null);
  const [outbox, setOutbox] = useState<EmailOutboxRow[]>([]);
  const [outboxPage, setOutboxPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [suppressions, setSuppressions] = useState<EmailSuppressionRow[]>([]);
  const [suppPage, setSuppPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingDeleteHash, setPendingDeleteHash] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sum = await adminFetch<{ byStatus: Array<{ status: string; count: number }>; suppressionsCount: number }>("/api/admin/emails/summary");
      setSummary(sum);
      if (tab === "outbox") {
        const params = new URLSearchParams({ page: String(outboxPage.page), limit: "20" });
        if (statusFilter) params.set("status", statusFilter);
        const res = await adminFetch<PaginatedResponse<EmailOutboxRow>>(`/api/admin/emails/outbox?${params}`);
        setOutbox(res.items);
        setOutboxPage(res.pagination);
      } else {
        const res = await adminFetch<PaginatedResponse<EmailSuppressionRow>>(`/api/admin/emails/suppressions?page=${suppPage.page}&limit=20`);
        setSuppressions(res.items);
        setSuppPage(res.pagination);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load email operations");
    } finally {
      setLoading(false);
    }
  }, [tab, statusFilter, outboxPage.page, suppPage.page]);

  useEffect(() => {
    void load();
  }, [load]);

  const retryJob = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/emails/outbox/${id}/retry`, { method: "POST" });
      setNotice("Failed email job re-queued for delivery.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
    }
  };

  const removeSuppression = async (hash: string) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/emails/suppressions/${hash}`, { method: "DELETE" });
      setNotice("Email suppression removed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove suppression");
    }
  };

  const countFor = (s: string) =>
    summary?.byStatus
      .filter((x) => x.status.toUpperCase() === s.toUpperCase())
      .reduce((acc, x) => acc + x.count, 0) ?? 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Email Operations</h1>
          <p className="page-subtitle">Outbox queue, delivery failures, retries, and recipient suppressions</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="card"><div className="stat-value">{countFor("PENDING") + countFor("RETRY")}</div><div className="stat-label">Pending / Retry</div></div>
        <div className="card"><div className="stat-value">{countFor("PROCESSING")}</div><div className="stat-label">Processing</div></div>
        <div className="card"><div className="stat-value">{countFor("SENT")}</div><div className="stat-label">Sent</div></div>
        <div className="card"><div className="stat-value">{countFor("FAILED")}</div><div className="stat-label">Failed · {summary?.suppressionsCount ?? 0} Suppressed</div></div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab${tab === "outbox" ? " active" : ""}`} onClick={() => setTab("outbox")}>Outbox</button>
        <button type="button" className={`tab${tab === "suppressions" ? " active" : ""}`} onClick={() => setTab("suppressions")}>
          Suppressions ({summary?.suppressionsCount ?? 0})
        </button>
      </div>

      {tab === "outbox" && (
        <>
          <div className="toolbar">
            <select className="select" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setOutboxPage((p) => ({ ...p, page: 1 })); }}>
              <option value="">All statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="RETRY">RETRY</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="SENT">SENT</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>
          <div className="table-wrap">
            {loading ? (
              <div className="empty-state">Loading outbox...</div>
            ) : outbox.length === 0 ? (
              <div className="empty-state">Email outbox is empty.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Template / Profile</th>
                    <th>Status</th>
                    <th>Attempts</th>
                    <th>Error / Provider ID</th>
                    <th>Created</th>
                    {canWrite && <th>Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {outbox.map((j) => (
                    <tr key={j.id}>
                      <td>
                        <div className="mono">{j.template_key}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{j.delivery_profile || "default"}</div>
                      </td>
                      <td><StatusBadge value={j.status} /></td>
                      <td className="mono">{j.attempt_count}</td>
                      <td className="mono" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {j.last_error_code || j.provider_message_id || "—"}
                      </td>
                      <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(j.created_at)}</td>
                      {canWrite && (
                        <td>
                          {j.status.toUpperCase() === "FAILED" ? (
                            <button type="button" className="btn btn-sm" onClick={() => void retryJob(j.id)}>Retry</button>
                          ) : (
                            <span style={{ color: "var(--text-muted)", fontSize: 12 }}>—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <PaginationBar pagination={outboxPage} onPageChange={(p) => setOutboxPage((prev) => ({ ...prev, page: p }))} />
          </div>
        </>
      )}

      {tab === "suppressions" && (
        <div className="table-wrap">
          {loading ? (
            <div className="empty-state">Loading suppressions...</div>
          ) : suppressions.length === 0 ? (
            <div className="empty-state">No suppressed email hashes.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>SHA-256 Email Hash</th>
                  <th>Reason</th>
                  <th>Source</th>
                  <th>Created</th>
                  {canWrite && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {suppressions.map((s) => (
                  <tr key={s.email_hash}>
                    <td className="mono">{s.email_hash.slice(0, 16)}…</td>
                    <td><StatusBadge value={s.reason} /></td>
                    <td>{s.source || "—"}</td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(s.created_at)}</td>
                    {canWrite && (
                      <td>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => setPendingDeleteHash(s.email_hash)}>
                          Remove
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <PaginationBar pagination={suppPage} onPageChange={(p) => setSuppPage((prev) => ({ ...prev, page: p }))} />
        </div>
      )}

      <ConfirmationDialog
        open={Boolean(pendingDeleteHash)}
        tier="reversible"
        destructive
        title="Remove Email Suppression"
        description="Remove this recipient hash from the suppression list? Future emails may resume delivery to this address."
        confirmLabel="Remove"
        onCancel={() => setPendingDeleteHash(null)}
        onConfirm={() => {
          if (!pendingDeleteHash) return;
          const hash = pendingDeleteHash;
          setPendingDeleteHash(null);
          void removeSuppression(hash);
        }}
      />
    </div>
  );
};
