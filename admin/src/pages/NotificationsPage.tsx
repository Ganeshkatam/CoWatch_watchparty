import React, { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, Send } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { Modal, StatusBadge } from "../components/Ui";
import { ConfirmationDialog } from "../components/feedback";
import type { AnnouncementRow } from "../types";

export const NotificationsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission("announcements:write");

  const [items, setItems] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [level, setLevel] = useState("info");
  const [isActive, setIsActive] = useState(true);

  const [showBroadcast, setShowBroadcast] = useState(false);
  const [bTitle, setBTitle] = useState("");
  const [bBody, setBBody] = useState("");
  const [bSendEmail, setBSendEmail] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AnnouncementRow | null>(null);
  const [bReason, setBReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<{ items: AnnouncementRow[] }>("/api/admin/announcements");
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load announcements");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createAnnouncement = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch("/api/admin/announcements", {
        method: "POST",
        body: { title, body, level, is_active: isActive },
      });
      setNotice("Announcement created.");
      setShowCreate(false);
      setTitle("");
      setBody("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create announcement");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (item: AnnouncementRow) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/announcements/${item.id}`, {
        method: "PATCH",
        body: { is_active: !item.is_active },
      });
      setNotice(`Announcement ${!item.is_active ? "activated" : "deactivated"}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update announcement");
    }
  };

  const removeAnnouncement = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/announcements/${id}`, { method: "DELETE" });
      setNotice("Announcement deleted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete announcement");
    }
  };

  const sendBroadcast = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<{ recipients: number; emailsQueued?: number }>("/api/admin/notifications/broadcast", {
        method: "POST",
        body: { title: bTitle, body: bBody, reason: bReason, sendEmail: bSendEmail },
      });
      setNotice(
        `Sent to ${res.recipients} verified user(s)${bSendEmail ? ` (${res.emailsQueued ?? 0} email(s) queued for opted-in users)` : ""}.`,
      );
      setShowBroadcast(false);
      setBSendEmail(false);
      setBTitle("");
      setBBody("");
      setBReason("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Broadcast failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notifications & Announcements</h1>
          <p className="page-subtitle">Manage platform announcements and send in-app notices to verified accounts</p>
        </div>
        <div className="row-gap">
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          {canWrite && (
            <>
              <button type="button" className="btn btn-sm" onClick={() => setShowBroadcast(true)}>
                <Send size={14} /> Broadcast In-App
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowCreate(true)}>
                <Plus size={14} /> New Announcement
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="table-wrap">
        {loading ? (
          <div className="empty-state">Loading announcements...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">No announcements created yet.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Title & Body</th>
                <th>Level</th>
                <th>Status</th>
                <th>Created</th>
                {canWrite && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{a.title}</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)", maxWidth: 420 }}>{a.body}</div>
                  </td>
                  <td><StatusBadge value={a.level} /></td>
                  <td><StatusBadge value={a.is_active ? "active" : "inactive"} /></td>
                  <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(a.created_at)}</td>
                  {canWrite && (
                    <td>
                      <div className="row-gap">
                        <button type="button" className="btn btn-sm" onClick={() => void toggleActive(a)}>
                          {a.is_active ? "Deactivate" : "Activate"}
                        </button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => setPendingDelete(a)}>
                          Delete
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showCreate && (
        <Modal title="New Platform Announcement" onClose={() => setShowCreate(false)}>
          <div className="field">
            <label>Title</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="field">
            <label>Level</label>
            <select className="select" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="info">info</option>
              <option value="warning">warning</option>
              <option value="maintenance">maintenance</option>
              <option value="critical">critical</option>
            </select>
          </div>
          <div className="field">
            <label>Body</label>
            <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div className="field">
            <label>
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} style={{ marginRight: 8 }} />
              Publish immediately
            </label>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setShowCreate(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || title.trim().length < 2 || body.trim().length < 2} onClick={() => void createAnnouncement()}>
              {busy ? "Creating..." : "Create"}
            </button>
          </div>
        </Modal>
      )}

      {showBroadcast && (
        <Modal title="Broadcast In-App Notification" onClose={() => setShowBroadcast(false)}>
          <div className="alert alert-warning">
            Creates a <code>SYSTEM_ANNOUNCEMENT</code> notification for every verified user account.
          </div>
          <div className="field">
            <label>Title</label>
            <input className="input" value={bTitle} onChange={(e) => setBTitle(e.target.value)} />
          </div>
          <div className="field">
            <label>Message</label>
            <textarea className="textarea" value={bBody} onChange={(e) => setBBody(e.target.value)} />
          </div>
          <div className="field">
            <label>Audit Reason</label>
            <input className="input" value={bReason} onChange={(e) => setBReason(e.target.value)} />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 12 }}>
            <input type="checkbox" checked={bSendEmail} onChange={(e) => setBSendEmail(e.target.checked)} />
            Also queue email for users opted into system announcement emails
          </label>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setShowBroadcast(false)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || bTitle.trim().length < 2 || bBody.trim().length < 2 || bReason.trim().length < 3}
              onClick={() => void sendBroadcast()}
            >
              {busy ? "Sending..." : "Send Broadcast"}
            </button>
          </div>
        </Modal>
      )}

      <ConfirmationDialog
        open={Boolean(pendingDelete)}
        tier="reversible"
        destructive
        title="Delete Announcement"
        description={pendingDelete ? `Permanently delete "${pendingDelete.title}"?` : ""}
        confirmLabel="Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const id = pendingDelete.id;
          setPendingDelete(null);
          void removeAnnouncement(id);
        }}
      />
    </div>
  );
};
