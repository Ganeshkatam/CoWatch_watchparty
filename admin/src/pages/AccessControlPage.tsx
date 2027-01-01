import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { formatPermissionLabel, formatRoleLabel } from "../lib/permissions";
import { useStaggerChildren } from "../theme/motion";
import { Button } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import { DataTable, EmptyState, StatusBadge, type ColumnDef } from "../components/data-display";
import { ConfirmationDialog, ErrorState, Modal, useToast } from "../components/feedback";
import { FormActions, FormField, Select, TextInput } from "../components/forms";
import type { AdminMemberRow, AdminPermission, AdminRole } from "../types";

export const AccessControlPage: React.FC = () => {
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const showGrant = searchParams.get("modal") === "grant";
  const setShowGrant = useCallback(
    (open: boolean) => {
      const params = new URLSearchParams(searchParams);
      if (open) params.set("modal", "grant");
      else params.delete("modal");
      setSearchParams(params, { replace: false });
    },
    [searchParams, setSearchParams],
  );

  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [rolePermissions, setRolePermissions] = useState<Record<string, AdminPermission[]>>({});
  const [members, setMembers] = useState<AdminMemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("moderator");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<AdminMemberRow | null>(null);
  const [pendingRoleChange, setPendingRoleChange] = useState<{ member: AdminMemberRow; nextRole: AdminRole } | null>(null);

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.05 });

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
    try {
      await adminFetch("/api/admin/access/members", {
        method: "POST",
        body: { email: email.trim(), role, notes: notes.trim() || undefined },
      });
      push(`Granted ${role} to ${email.trim()}.`, "success");
      setShowGrant(false);
      setEmail("");
      setNotes("");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to grant role", "danger");
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (userId: string, nextRole: AdminRole) => {
    try {
      await adminFetch(`/api/admin/access/members/${userId}`, {
        method: "PATCH",
        body: { role: nextRole },
      });
      push(`Updated role to ${nextRole}.`, "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to update role", "danger");
    }
  };

  const revokeMember = async (userId: string) => {
    try {
      await adminFetch(`/api/admin/access/members/${userId}`, { method: "DELETE" });
      push("Administrator access revoked.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to revoke access", "danger");
    }
  };

  const roleOptions = useMemo(() => roles.map((r) => ({ value: r, label: formatRoleLabel(r) })), [roles]);

  const memberColumns = useMemo<ColumnDef<AdminMemberRow>[]>(() => [
    {
      key: "admin",
      header: "Administrator",
      render: (m) => (
        <div>
          <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
            {m.display_name || m.username || m.email}
          </div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{m.email}</div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Role",
      render: (m) =>
        m.revoked_at ? (
          <StatusBadge value={m.role} label={formatRoleLabel(m.role)} tone="neutral" />
        ) : (
          <Select
            aria-label={`Role for ${m.email || m.user_id}`}
            value={m.role}
            options={roleOptions}
            onChange={(e) => {
              const nextRole = e.target.value as AdminRole;
              if (nextRole !== m.role) {
                setPendingRoleChange({ member: m, nextRole });
              }
            }}
            style={{ maxWidth: 180 }}
          />
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (m) => <StatusBadge value={m.revoked_at ? "revoked" : "active"} />,
    },
    {
      key: "granted",
      header: "Granted",
      render: (m) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(m.granted_at)}</span>,
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (m) =>
        !m.revoked_at ? (
          <Button size="sm" variant="danger-subtle" onClick={() => setPendingRevoke(m)}>
            Revoke
          </Button>
        ) : (
          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
            Revoked {formatDate(m.revoked_at)}
          </span>
        ),
    },
  ], [roleOptions]);

  const matrixColumns = useMemo<ColumnDef<AdminRole>[]>(() => [
    {
      key: "role",
      header: "Role",
      width: 160,
      render: (r) => <StatusBadge value={r} label={formatRoleLabel(r)} tone="brand" />,
    },
    {
      key: "perms",
      header: "What This Role Can Do",
      render: (r) => (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)" }}>
          {(rolePermissions[r] || []).map((perm) => (
            <span className="cw-badge cw-badge-neutral" key={perm}>
              {formatPermissionLabel(perm)}
            </span>
          ))}
        </div>
      ),
    },
  ], [rolePermissions]);

  return (
    <div>
      <PageHeader
        title="Admin Access Control"
        subtitle="Manage administrator roles and what each team member can do"
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Access Control" }]} />}
        actions={
          <>
            <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
            <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={() => setShowGrant(true)}>
              Grant Role
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <DataTable
          ariaLabel="Administrator members"
          columns={memberColumns}
          rows={members}
          rowKey={(m) => m.user_id}
          loading={loading}
          empty={<EmptyState icon={<ShieldCheck size={20} />} title="No administrators found" description="Grant an existing CoWatch account an admin role to get started." />}
        />

        <section className="cw-card" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ padding: "var(--space-4) var(--space-5)", borderBottom: "1px solid var(--border)" }}>
            <h2 style={{ margin: 0, fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
              Role Permission Matrix
            </h2>
          </div>
          <DataTable
            ariaLabel="Role permission matrix"
            columns={matrixColumns}
            rows={roles}
            rowKey={(r) => r}
            loading={loading}
          />
        </section>
      </div>

      <Modal
        open={showGrant}
        title="Grant Administrator Role"
        onClose={() => setShowGrant(false)}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => setShowGrant(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!email.trim()} onClick={() => void grantRole()}>
              Grant Access
            </Button>
          </FormActions>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <FormField label="Existing CoWatch Account Email" htmlFor="ac-grant-email" required>
            <TextInput
              id="ac-grant-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@example.com"
            />
          </FormField>
          <FormField label="Role" htmlFor="ac-grant-role">
            <Select
              id="ac-grant-role"
              value={role}
              options={roleOptions}
              onChange={(e) => setRole(e.target.value as AdminRole)}
            />
          </FormField>
          <FormField label="Notes (optional)" htmlFor="ac-grant-notes">
            <TextInput id="ac-grant-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
        </div>
      </Modal>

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
