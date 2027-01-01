import React, { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { Modal, StatusBadge } from "../components/Ui";
import { ConfirmationDialog } from "../components/feedback";
import type { AdminMemberRow, AdminPermission, AdminRole } from "../types";

export const AccessControlPage: React.FC = () => {
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [rolePermissions, setRolePermissions] = useState<Record<string, AdminPermission[]>>({});
  const [members, setMembers] = useState<AdminMemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showGrant, setShowGrant] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("moderator");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<AdminMemberRow | null>(null);
  const [pendingRoleChange, setPendingRoleChange] = useState<{ member: AdminMemberRow; nextRole: AdminRole } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<{
        roles: AdminRole[];
        rolePermissions: Record<string, AdminPermission[]>;
        members: AdminMemberRow[];
      }>("/api/admin/access/members");
      setRoles(res.roles);
      setRolePermissions(res.rolePermissions);
      setMembers(res.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin members");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const grantRole = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch("/api/admin/access/members", {
        method: "POST",
        body: { email: email.trim(), role, notes: notes.trim() || undefined },
      });
      setNotice(`Granted ${role} to ${email.trim()}.`);
      setShowGrant(false);
      setEmail("");
      setNotes("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to grant role");
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (userId: string, nextRole: AdminRole) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/access/members/${userId}`, {
        method: "PATCH",
        body: { role: nextRole },
      });
      setNotice(`Updated role to ${nextRole}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  };

  const revokeMember = async (userId: string) => {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/access/members/${userId}`, { method: "DELETE" });
      setNotice("Administrator access revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke access");
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Admin Access Control</h1>
          <p className="page-subtitle">Authoritative server-side RBAC membership and permission matrix</p>
        </div>
        <div className="row-gap">
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowGrant(true)}>
            <Plus size={14} /> Grant Role
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      <div className="table-wrap" style={{ marginBottom: 16 }}>
        {loading ? (
          <div className="empty-state">Loading administrators...</div>
        ) : members.length === 0 ? (
          <div className="empty-state">No administrators found.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Administrator</th>
                <th>Role</th>
                <th>Status</th>
                <th>Granted</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.user_id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{m.display_name || m.username || m.email}</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{m.email}</div>
                  </td>
                  <td>
                    {m.revoked_at ? (
                      <span className="badge">{m.role}</span>
                    ) : (
                      <select
                        className="select"
                        value={m.role}
                        onChange={(e) => {
                          const nextRole = e.target.value as AdminRole;
                          if (nextRole !== m.role) {
                            setPendingRoleChange({ member: m, nextRole });
                          }
                        }}
                      >
                        {roles.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td><StatusBadge value={m.revoked_at ? "revoked" : "active"} /></td>
                  <td style={{ fontSize: 12, color: "var(--text-muted)" }}>{formatDate(m.granted_at)}</td>
                  <td>
                    {!m.revoked_at ? (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setPendingRevoke(m)}>
                        Revoke
                      </button>
                    ) : (
                      <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Revoked {formatDate(m.revoked_at)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">Role Permission Matrix</h2>
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Granted Permissions</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r}>
                <td><span className="badge badge-accent">{r}</span></td>
                <td>
                  <div className="row-gap">
                    {(rolePermissions[r] || []).map((perm) => (
                      <span className="badge mono" key={perm}>{perm}</span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showGrant && (
        <Modal title="Grant Administrator Role" onClose={() => setShowGrant(false)}>
          <div className="field">
            <label>Existing CoWatch Account Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" />
          </div>
          <div className="field">
            <label>Role</label>
            <select className="select" value={role} onChange={(e) => setRole(e.target.value as AdminRole)}>
              {roles.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Notes (optional)</label>
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setShowGrant(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !email.trim()} onClick={() => void grantRole()}>
              {busy ? "Granting..." : "Grant Access"}
            </button>
          </div>
        </Modal>
      )}

      <ConfirmationDialog
        open={Boolean(pendingRoleChange)}
        tier="reason-required"
        title="Confirm Admin Role Change"
        description={
          pendingRoleChange
            ? `Change ${pendingRoleChange.member.email || pendingRoleChange.member.user_id} from ${pendingRoleChange.member.role} to ${pendingRoleChange.nextRole}?`
            : ""
        }
        confirmLabel="Update Role"
        onCancel={() => setPendingRoleChange(null)}
        onConfirm={() => {
          if (!pendingRoleChange) return;
          const target = pendingRoleChange;
          setPendingRoleChange(null);
          void changeRole(target.member.user_id, target.nextRole);
        }}
      />

      <ConfirmationDialog
        open={Boolean(pendingRevoke)}
        tier="reason-required"
        destructive
        title="Revoke Administrator Access"
        description={
          pendingRevoke
            ? `Immediately revoke admin panel access for ${pendingRevoke.email || pendingRevoke.user_id}?`
            : ""
        }
        confirmLabel="Revoke Access"
        onCancel={() => setPendingRevoke(null)}
        onConfirm={() => {
          if (!pendingRevoke) return;
          const target = pendingRevoke;
          setPendingRevoke(null);
          void revokeMember(target.user_id);
        }}
      />
    </div>
  );
};
