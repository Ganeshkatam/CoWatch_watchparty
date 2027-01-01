import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { Modal, PaginationBar, StatusBadge } from "../components/Ui";
import { ConfirmationDialog } from "../components/feedback";
import type { AbuseReportRow, FeedbackRow, PaginatedResponse, RoomBanRow } from "../types";

const ALLOWED_FEEDBACK_TRANSITIONS: Record<string, string[]> = {
  new: ["reviewed", "dismissed"],
  reviewed: ["actioned", "dismissed", "new"],
  actioned: ["reviewed", "dismissed"],
  dismissed: ["reviewed"],
};

export const ModerationPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("moderation:write");

  const [tab, setTab] = useState<"reports" | "feedback" | "bans">("reports");
  const [reports, setReports] = useState<AbuseReportRow[]>([]);
  const [reportPage, setReportPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [feedbackItems, setFeedbackItems] = useState<FeedbackRow[]>([]);
  const [feedbackPage, setFeedbackPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [bans, setBans] = useState<RoomBanRow[]>([]);
  const [banPage, setBanPage] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [reportModal, setReportModal] = useState<AbuseReportRow | null>(null);
  const [nextReportStatus, setNextReportStatus] = useState("investigating");
  const [pendingBanRevoke, setPendingBanRevoke] = useState<RoomBanRow | null>(null);
  const [reportNotes, setReportNotes] = useState("");

  const [fbModal, setFbModal] = useState<FeedbackRow | null>(null);
  const [nextFbStatus, setNextFbStatus] = useState("reviewed");
  const [fbNotes, setFbNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const loadReports = useCallback(async (page = 1) => {
    const res = await adminFetch<PaginatedResponse<AbuseReportRow>>(`/api/admin/moderation/reports?page=${page}&limit=20`);
    setReports(res.items);
    setReportPage(res.pagination);
  }, []);

  const loadFeedback = useCallback(async (page = 1) => {
    const res = await adminFetch<PaginatedResponse<FeedbackRow>>(`/api/admin/feedback?page=${page}&limit=20`);
    setFeedbackItems(res.items);
    setFeedbackPage(res.pagination);
  }, []);

  const loadBans = useCallback(async (page = 1) => {
    const res = await adminFetch<PaginatedResponse<RoomBanRow>>(`/api/admin/moderation/bans?page=${page}&limit=20`);
    setBans(res.items);
    setBanPage(res.pagination);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === "reports") await loadReports(reportPage.page);
      else if (tab === "feedback") await loadFeedback(feedbackPage.page);
      else await loadBans(banPage.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load moderation data");
    } finally {
      setLoading(false);
    }
  }, [tab, loadReports, loadFeedback, loadBans, reportPage.page, feedbackPage.page, banPage.page]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submitReportUpdate = async () => {
    if (!reportModal) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/moderation/reports/${reportModal.id}`, {
        method: "PATCH",
        body: { status: nextReportStatus, notes: reportNotes.trim() || undefined },
      });
      setNotice(`Report updated to ${nextReportStatus}.`);
      setReportModal(null);
      await loadReports(reportPage.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update report");
    } finally {
      setBusy(false);
    }
  };

  const submitFeedbackUpdate = async () => {
    if (!fbModal) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/feedback/${fbModal.id}/status`, {
        method: "PATCH",
        body: {
          status: nextFbStatus,
          review_notes: fbNotes.trim() || undefined,
          expected_status: fbModal.status,
        },
      });
      setNotice(`Feedback updated to ${nextFbStatus}.`);
      setFbModal(null);
      await loadFeedback(feedbackPage.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update feedback");
    } finally {
      setBusy(false);
    }
  };

  const revokeBan = async (banId: string) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/moderation/bans/${banId}`, { method: "DELETE" });
      setNotice("Room ban revoked.");
      await loadBans(banPage.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke ban");
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Moderation</h1>
          <p className="page-subtitle">Abuse reports, user feedback triage, and active room bans</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="tabs">
        <button type="button" className={`tab${tab === "reports" ? " active" : ""}`} onClick={() => setTab("reports")}>
          Abuse Reports ({reportPage.total})
        </button>
        <button type="button" className={`tab${tab === "feedback" ? " active" : ""}`} onClick={() => setTab("feedback")}>
          Feedback ({feedbackPage.total})
        </button>
        <button type="button" className={`tab${tab === "bans" ? " active" : ""}`} onClick={() => setTab("bans")}>
          Room Bans ({banPage.total})
        </button>
      </div>

      {tab === "reports" && (
        <div className="table-wrap">
          {loading ? (
            <div className="empty-state">Loading abuse reports...</div>
          ) : reports.length === 0 ? (
            <div className="empty-state">No abuse reports found.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Category / Reason</th>
                  <th>Reporter</th>
                  <th>Target</th>
                  <th>Status</th>
                  <th>Filed</th>
                  {canWrite && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{r.category}</div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", maxWidth: 360 }}>{r.reason}</div>
                    </td>
                    <td>{r.reporter_username || r.reporter_user_id.slice(0, 8)}</td>
                    <td className="mono">{r.target_username || r.target_user_id || r.target_room_id || "—"}</td>
                    <td><StatusBadge value={r.status} /></td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(r.created_at)}</td>
                    {canWrite && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setReportModal(r);
                            setNextReportStatus(r.status === "pending" ? "investigating" : "resolved");
                            setReportNotes("");
                          }}
                        >
                          Update
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <PaginationBar pagination={reportPage} onPageChange={(p) => void loadReports(p)} />
        </div>
      )}

      {tab === "feedback" && (
        <div className="table-wrap">
          {loading ? (
            <div className="empty-state">Loading feedback...</div>
          ) : feedbackItems.length === 0 ? (
            <div className="empty-state">No feedback submissions found.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Type / Context</th>
                  <th>Message</th>
                  <th>Rating</th>
                  <th>Status</th>
                  <th>Submitted</th>
                  {canWrite && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {feedbackItems.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{f.type}</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{f.context}</div>
                    </td>
                    <td style={{ maxWidth: 360 }}>{f.message}</td>
                    <td className="mono">{f.rating ?? "—"}</td>
                    <td><StatusBadge value={f.status} /></td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(f.created_at)}</td>
                    {canWrite && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setFbModal(f);
                            const validNext = ALLOWED_FEEDBACK_TRANSITIONS[f.status] || [];
                            setNextFbStatus(validNext[0] || "reviewed");
                            setFbNotes(f.review_notes || "");
                          }}
                        >
                          Triage
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <PaginationBar pagination={feedbackPage} onPageChange={(p) => void loadFeedback(p)} />
        </div>
      )}

      {tab === "bans" && (
        <div className="table-wrap">
          {loading ? (
            <div className="empty-state">Loading room bans...</div>
          ) : bans.length === 0 ? (
            <div className="empty-state">No active room bans.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Banned Identity</th>
                  <th>Reason</th>
                  <th>Created</th>
                  {canWrite && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {bans.map((b) => (
                  <tr key={b.id}>
                    <td>{b.roomTitle || b.roomId.slice(0, 8)}</td>
                    <td className="mono">{b.username || b.user_id || b.client_identity}</td>
                    <td>{b.reason || "—"}</td>
                    <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(b.created_at)}</td>
                    {canWrite && (
                      <td>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => setPendingBanRevoke(b)}>
                          Revoke Ban
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <PaginationBar pagination={banPage} onPageChange={(p) => void loadBans(p)} />
        </div>
      )}

      {reportModal && (
        <Modal title="Update Abuse Report" onClose={() => setReportModal(null)}>
          <p style={{ marginTop: 0, fontSize: 13, color: "var(--text-secondary)" }}>{reportModal.reason}</p>
          <div className="field">
            <label>Status</label>
            <select className="select" value={nextReportStatus} onChange={(e) => setNextReportStatus(e.target.value)}>
              <option value="pending">pending</option>
              <option value="investigating">investigating</option>
              <option value="resolved">resolved</option>
              <option value="dismissed">dismissed</option>
            </select>
          </div>
          <div className="field">
            <label>Audit Notes</label>
            <textarea className="textarea" value={reportNotes} onChange={(e) => setReportNotes(e.target.value)} />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setReportModal(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void submitReportUpdate()}>
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </Modal>
      )}

      {fbModal && (
        <Modal title="Triage Feedback" onClose={() => setFbModal(null)}>
          <p style={{ marginTop: 0, fontSize: 13, color: "var(--text-secondary)" }}>{fbModal.message}</p>
          <div className="field">
            <label>Next Status (current: {fbModal.status})</label>
            <select className="select" value={nextFbStatus} onChange={(e) => setNextFbStatus(e.target.value)}>
              {(ALLOWED_FEEDBACK_TRANSITIONS[fbModal.status] || []).map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Review Notes</label>
            <textarea className="textarea" value={fbNotes} onChange={(e) => setFbNotes(e.target.value)} />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setFbModal(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void submitFeedbackUpdate()}>
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </Modal>
      )}

      <ConfirmationDialog
        open={Boolean(pendingBanRevoke)}
        tier="reason-required"
        destructive
        title="Revoke Room Ban"
        description={
          pendingBanRevoke
            ? `Revoke ban for ${pendingBanRevoke.username || pendingBanRevoke.user_id || pendingBanRevoke.client_identity || "this user"} in room ${pendingBanRevoke.roomTitle || pendingBanRevoke.roomId.slice(0, 8)}?`
            : ""
        }
        confirmLabel="Revoke Ban"
        onCancel={() => setPendingBanRevoke(null)}
        onConfirm={() => {
          if (!pendingBanRevoke) return;
          const id = pendingBanRevoke.id;
          setPendingBanRevoke(null);
          void revokeBan(id);
        }}
      />
    </div>
  );
};
