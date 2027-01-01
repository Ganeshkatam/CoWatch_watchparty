import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  Check,
  Download,
  KeyRound,
  Layers,
  Lock,
  Monitor,
  Plus,
  RefreshCw,
  ScrollText,
  Settings,
  Shield,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { adminFetch, formatDate } from "../lib/api";
import { useAdminRealtime } from "../lib/realtime";
import { useAuth } from "../context/AuthContext";
import { formatPermissionLabel, formatRoleLabel } from "../lib/permissions";
import { useStaggerChildren } from "../theme/motion";
import { Button, Tabs } from "../components/ui/index";
import { Breadcrumbs, PageHeader } from "../components/navigation";
import {
  Avatar,
  ChartContainer,
  DataTable,
  EmptyState,
  MetricCard,
  StatusBadge,
  type ColumnDef,
} from "../components/data-display";
import { ConfirmationDialog, ErrorState, Modal, Skeleton, useToast } from "../components/feedback";
import { FormActions, FormField, Select, Switch, Textarea, TextInput } from "../components/forms";
import type {
  AccessActivityRow,
  AccessOverviewPayload,
  AccessSessionRow,
  AdminMemberRow,
  AdminPermission,
  AdminRole,
} from "../types";

type AccessTab = "overview" | "roles" | "admins" | "permissions" | "policies" | "sessions";
const VALID_TABS = new Set<AccessTab>(["overview", "roles", "admins", "permissions", "policies", "sessions"]);

const ROLE_DESCRIPTIONS: Readonly<Record<AdminRole, string>> = {
  super_admin: "Full platform control, team access, and critical actions.",
  moderator: "Manage users, rooms, reports, and review activity history.",
  support: "Assist members, handle reports, and manage email queues.",
  analyst: "Read-only access to dashboards, reports, and system status.",
};

const MODULE_GROUPS: Array<{ label: string; perms: AdminPermission[] }> = [
  { label: "Manage Users", perms: ["users:read", "users:write"] },
  { label: "Manage Rooms", perms: ["rooms:read", "rooms:moderate"] },
  { label: "Moderation & Reports", perms: ["moderation:read", "moderation:write"] },
  { label: "Subscriptions & Limits", perms: ["subscriptions:read", "subscriptions:write"] },
  { label: "Announcements & Emails", perms: ["announcements:read", "emails:read"] },
  { label: "Analytics & System", perms: ["overview:read", "system:read"] },
  { label: "Team Access Control", perms: ["access:manage"] },
];

function formatActivityTitle(item: AccessActivityRow): string {
  const cleaned = item.title
    .replace(/\./g, " ")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return item.actor ? `${cleaned} · ${item.actor}` : cleaned;
}

function summarizeDevice(ua: string | null): string {
  if (!ua) return "Unknown browser";
  if (/Edg\//i.test(ua)) return "Edge Browser";
  if (/Chrome\//i.test(ua)) return "Chrome Browser";
  if (/Firefox\//i.test(ua)) return "Firefox Browser";
  if (/Safari\//i.test(ua)) return "Safari Browser";
  return "Web Browser";
}

function csvCell(v: string | number | boolean | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const AccessControlPage: React.FC = () => {
  const { principal, hasPermission } = useAuth();
  const canReadAudit = hasPermission("audit:read");
  const navigate = useNavigate();
  const { push } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") || "overview";
  const tab: AccessTab = VALID_TABS.has(rawTab as AccessTab) ? (rawTab as AccessTab) : "overview";
  const showGrant = searchParams.get("modal") === "grant";

  const updateParams = useCallback(
    (patch: Record<string, string | null>, replace = false) => {
      const params = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v) params.delete(k);
        else params.set(k, v);
      }
      setSearchParams(params, { replace });
    },
    [searchParams, setSearchParams],
  );

  const [data, setData] = useState<AccessOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AdminRole>("moderator");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<AdminMemberRow | null>(null);
  const [pendingSessionRevoke, setPendingSessionRevoke] = useState<AccessSessionRow | null>(null);
  const [pendingRoleChange, setPendingRoleChange] = useState<{ member: AdminMemberRow; nextRole: AdminRole } | null>(null);
  const [policySaving, setPolicySaving] = useState(false);
  const [policyRequireReason, setPolicyRequireReason] = useState(true);
  const [policyMaxSessions, setPolicyMaxSessions] = useState("5");
  const [policyIpText, setPolicyIpText] = useState("");

  useStaggerChildren(containerRef, ":scope > *", { y: 8, duration: 0.24, stagger: 0.04, key: tab });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<AccessOverviewPayload>("/api/admin/access/members");
      setData(res);
      if (res.policyConfig) {
        setPolicyRequireReason(res.policyConfig.require_reason_for_sensitive_actions);
        setPolicyMaxSessions(String(res.policyConfig.max_admin_concurrent_sessions));
        setPolicyIpText(res.policyConfig.admin_ip_allowlist.join("\n"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load access control");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useAdminRealtime(["access", "audit"], () => {
    void load();
  });

  const savePolicies = async (next?: { requireReason?: boolean; maxSessions?: number; ips?: string[] }) => {
    setPolicySaving(true);
    try {
      const ipList = next?.ips ?? policyIpText.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      await adminFetch("/api/admin/access/policies", {
        method: "PATCH",
        body: {
          require_reason_for_sensitive_actions: next?.requireReason ?? policyRequireReason,
          max_admin_concurrent_sessions: next?.maxSessions ?? Number(policyMaxSessions),
          admin_ip_allowlist: ipList,
        },
      });
      push("Access policies updated.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Could not save access policies", "danger");
    } finally {
      setPolicySaving(false);
    }
  };

  const roles = data?.roles ?? [];
  const rolePermissions = data?.rolePermissions ?? {};
  const members = data?.members ?? [];
  const sessions = data?.sessions ?? [];
  const recentActivity = data?.recentActivity ?? [];
  const policies = data?.policies ?? [];
  const summary = data?.summary;

  const activeCountsByRole = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of members) {
      if (!m.revoked_at) map.set(m.role, (map.get(m.role) ?? 0) + 1);
    }
    return map;
  }, [members]);

  const grantRole = async () => {
    setBusy(true);
    try {
      await adminFetch("/api/admin/access/members", {
        method: "POST",
        body: { email: email.trim(), role, notes: notes.trim() || undefined },
      });
      push(`Granted ${formatRoleLabel(role)} access to ${email.trim()}.`, "success");
      updateParams({ modal: null });
      setEmail("");
      setNotes("");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to grant access", "danger");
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
      push(`Updated role to ${formatRoleLabel(nextRole)}.`, "success");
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

  const revokeSession = async (sessionId: string) => {
    try {
      await adminFetch(`/api/admin/access/sessions/${sessionId}`, { method: "DELETE" });
      push("Active session signed out.", "success");
      await load();
    } catch (err) {
      push(err instanceof Error ? err.message : "Failed to sign out session", "danger");
    }
  };

  const exportReport = () => {
    const lines = [
      ["name", "email", "role", "status", "two_step_verified", "active_sessions", "granted_at", "last_seen_at"].join(","),
      ...members.map((m) =>
        [
          csvCell(m.display_name || m.username || ""),
          csvCell(m.email || ""),
          csvCell(formatRoleLabel(m.role)),
          csvCell(m.revoked_at ? "Revoked" : "Active"),
          csvCell(m.mfa_enabled ? "Yes" : "No"),
          csvCell(m.active_sessions ?? 0),
          csvCell(m.granted_at),
          csvCell(m.last_seen_at || ""),
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cowatch-access-report.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    push("Access report exported.", "success");
  };

  const roleOptions = useMemo(() => roles.map((r) => ({ value: r, label: formatRoleLabel(r) })), [roles]);

  const memberColumns = useMemo<ColumnDef<AdminMemberRow>[]>(() => [
    {
      key: "admin",
      header: "Administrator",
      render: (m) => (
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Avatar name={m.display_name || m.username || m.email || "Admin"} size="sm" />
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
              {m.display_name || m.username || m.email}
              {principal?.userId === m.user_id ? " (You)" : ""}
            </div>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{m.email}</div>
          </div>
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
            style={{ maxWidth: 185 }}
          />
        ),
    },
    {
      key: "mfa",
      header: "2FA",
      render: (m) =>
        m.revoked_at ? (
          <span style={{ color: "var(--text-muted)" }}>—</span>
        ) : (
          <StatusBadge
            tone={m.mfa_enabled ? "success" : "warning"}
            value={m.mfa_enabled ? "verified" : "pending"}
            label={m.mfa_enabled ? "Protected" : "Not Set"}
          />
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (m) => <StatusBadge value={m.revoked_at ? "revoked" : "active"} label={m.revoked_at ? "Revoked" : "Active"} />,
    },
    {
      key: "sessions",
      header: "Sessions",
      render: (m) => <span className="cw-tabular">{m.active_sessions ?? 0}</span>,
    },
    {
      key: "lastSeen",
      header: "Last Active",
      render: (m) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(m.last_seen_at || m.granted_at)}</span>,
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
          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Revoked</span>
        ),
    },
  ], [principal?.userId, roleOptions]);

  const sessionColumns = useMemo<ColumnDef<AccessSessionRow>[]>(() => [
    {
      key: "admin",
      header: "Administrator",
      render: (s) => (
        <div>
          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
            {s.display_name || s.username || s.email || "Administrator"}
          </div>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{s.email}</div>
        </div>
      ),
    },
    { key: "role", header: "Role", render: (s) => <StatusBadge value={s.role} label={formatRoleLabel(s.role)} tone="brand" /> },
    { key: "device", header: "Device", render: (s) => summarizeDevice(s.user_agent) },
    { key: "ip", header: "Location / IP", render: (s) => <span className="cw-mono">{s.ip_address || "—"}</span> },
    { key: "seen", header: "Last Active", render: (s) => <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{formatDate(s.last_seen_at || s.created_at)}</span> },
    {
      key: "action",
      header: "Action",
      align: "right",
      render: (s) => (
        <Button size="sm" variant="danger-subtle" onClick={() => setPendingSessionRevoke(s)}>
          Sign Out
        </Button>
      ),
    },
  ], []);

  const renderPermissionMatrix = () => (
    <div className="cw-matrix-wrap">
      <table className="cw-matrix-table" aria-label="Role permission comparison">
        <thead>
          <tr>
            <th>Module / Capability</th>
            {roles.map((r) => (
              <th key={r}>{formatRoleLabel(r).replace(" Administrator", "")}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MODULE_GROUPS.map((group) => (
            <tr key={group.label}>
              <td>{group.label}</td>
              {roles.map((r) => {
                const granted = rolePermissions[r] || [];
                const allowed = group.perms.some((p) => granted.includes(p));
                return (
                  <td key={r}>
                    {allowed ? (
                      <span className="cw-matrix-check" aria-label="Allowed">
                        <Check size={14} />
                      </span>
                    ) : (
                      <span className="cw-matrix-dash" aria-label="Not allowed">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Access Control"
        subtitle="Manage admin roles, permissions, security policies, and active sessions."
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Access Control" }]} />}
        actions={
          <>
            <Button size="sm" variant="secondary" leftIcon={<Download size={14} />} onClick={exportReport} disabled={!data || loading}>
              Export Report
            </Button>
            <Button size="sm" variant="secondary" leftIcon={<RefreshCw size={14} />} onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
            <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={() => updateParams({ modal: "grant" })}>
              Add Administrator
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <Tabs<AccessTab>
          ariaLabel="Access control sections"
          value={tab}
          onChange={(next) => updateParams({ tab: next === "overview" ? null : next })}
          options={[
            { value: "overview", label: "Overview", icon: <Layers size={14} /> },
            { value: "roles", label: "Roles", icon: <Shield size={14} />, count: summary?.rolesCount ?? roles.length },
            { value: "admins", label: "Administrators", icon: <Users size={14} />, count: summary?.activeAdmins ?? 0 },
            { value: "permissions", label: "Permissions", icon: <KeyRound size={14} />, count: summary?.permissionsCount ?? 0 },
            { value: "policies", label: "Policies", icon: <Lock size={14} /> },
            { value: "sessions", label: "Sessions", icon: <Monitor size={14} />, count: summary?.activeSessions ?? 0 },
          ]}
        />

        <div className="cw-kpi-strip-5">
          <MetricCard
            label="Admin Accounts"
            value={summary?.activeAdmins ?? 0}
            meta={`${summary?.revokedAdmins ?? 0} revoked`}
            loading={loading && !data}
          />
          <MetricCard label="Roles" value={summary?.rolesCount ?? 4} meta="Built-in levels" loading={loading && !data} />
          <MetricCard label="Permissions" value={summary?.permissionsCount ?? 16} meta="Tracked capabilities" loading={loading && !data} />
          <MetricCard label="Active Sessions" value={summary?.activeSessions ?? 0} meta="Open right now" loading={loading && !data} />
          <MetricCard
            label="2FA Compliance"
            value={`${summary?.compliancePct ?? 100}%`}
            meta={`${summary?.mfaEnabledCount ?? 0} of ${summary?.activeAdmins ?? 0} protected`}
            loading={loading && !data}
          />
        </div>

        {tab === "overview" && (
          <>
            <div className="cw-grid-1-5-1">
              <ChartContainer
                title="Admin Roles"
                subtitle="Active members per role"
                actions={
                  <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => updateParams({ tab: "roles" })}>
                    View
                  </Button>
                }
              >
                {loading && !data ? (
                  <Skeleton height={160} />
                ) : (
                  <div>
                    {roles.map((r) => (
                      <div key={r} className="cw-role-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", fontSize: "var(--text-sm)" }}>
                            {formatRoleLabel(r)}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                            {ROLE_DESCRIPTIONS[r]}
                          </div>
                        </div>
                        <StatusBadge tone="brand" value={String(activeCountsByRole.get(r) ?? 0)} />
                      </div>
                    ))}
                  </div>
                )}
              </ChartContainer>

              <ChartContainer
                title="Permission Matrix"
                subtitle="Capabilities granted to each role"
                actions={
                  <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => updateParams({ tab: "permissions" })}>
                    Details
                  </Button>
                }
              >
                {loading && !data ? <Skeleton height={200} /> : renderPermissionMatrix()}
              </ChartContainer>

              <ChartContainer
                title="Access Policies"
                subtitle="Enforced platform safeguards"
                actions={
                  <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => updateParams({ tab: "policies" })}>
                    View
                  </Button>
                }
              >
                <div className="cw-service-list">
                  {policies.map((p) => (
                    <div key={p.id} className="cw-service-row">
                      <span style={{ color: "var(--text-heading)", fontWeight: "var(--weight-medium)", fontSize: "var(--text-sm)" }}>
                        {p.label}
                      </span>
                      <StatusBadge tone="success" value="active" label="Enforced" />
                    </div>
                  ))}
                </div>
              </ChartContainer>
            </div>

            <div className="cw-grid-1-5-1">
              <ChartContainer
                title="Administrators"
                subtitle="Active team accounts"
                actions={
                  <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => updateParams({ tab: "admins" })}>
                    View All
                  </Button>
                }
              >
                {members.length === 0 ? (
                  <EmptyState icon={<ShieldCheck size={20} />} title="No administrators" description="Add an existing member to grant access." />
                ) : (
                  <div className="cw-activity-list">
                    {members.slice(0, 5).map((m) => (
                      <div key={m.user_id} className="cw-activity-row">
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                          <Avatar name={m.display_name || m.username || m.email || "Admin"} size="sm" />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {m.display_name || m.username || m.email}
                              {principal?.userId === m.user_id ? " (You)" : ""}
                            </div>
                            <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                              {formatRoleLabel(m.role)}
                            </div>
                          </div>
                        </div>
                        <StatusBadge
                          tone={m.revoked_at ? "danger" : m.mfa_enabled ? "success" : "warning"}
                          value={m.revoked_at ? "revoked" : "active"}
                          label={m.revoked_at ? "Revoked" : m.mfa_enabled ? "Active" : "Needs 2FA"}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </ChartContainer>

              <ChartContainer
                title="Recent Access Activity"
                subtitle="Latest sign-ins and role changes"
                actions={
                  canReadAudit ? (
                    <Button size="sm" variant="ghost" rightIcon={<ArrowRight size={13} />} onClick={() => navigate("/audit-logs")}>
                      View Logs
                    </Button>
                  ) : undefined
                }
              >
                {recentActivity.length === 0 ? (
                  <EmptyState icon={<Activity size={20} />} title="No recent activity" description="Sign-ins and role updates will appear here." />
                ) : (
                  <div className="cw-activity-list">
                    {recentActivity.slice(0, 5).map((item) => (
                      <div key={`${item.kind}-${item.id}`} className="cw-activity-row">
                        <span style={{ color: "var(--text-heading)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {formatActivityTitle(item)}
                        </span>
                        <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", flexShrink: 0 }}>
                          {formatDate(item.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </ChartContainer>

              <ChartContainer title="Quick Actions" subtitle="Manage team access">
                <div className="cw-quick-grid-2">
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ modal: "grant" })}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <UserPlus size={14} /> Add Admin
                    </span>
                  </button>
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ tab: "roles" })}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Shield size={14} /> View Roles
                    </span>
                  </button>
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ tab: "permissions" })}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <KeyRound size={14} /> Permissions
                    </span>
                  </button>
                  <button type="button" className="cw-quick-action" onClick={() => updateParams({ tab: "sessions" })}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Monitor size={14} /> Sessions
                    </span>
                  </button>
                  {canReadAudit && (
                    <button type="button" className="cw-quick-action" onClick={() => navigate("/audit-logs")}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <ScrollText size={14} /> Audit Logs
                      </span>
                    </button>
                  )}
                  <button type="button" className="cw-quick-action" onClick={() => navigate("/account")}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Settings size={14} /> Settings
                    </span>
                  </button>
                </div>
              </ChartContainer>
            </div>
          </>
        )}

        {tab === "roles" && (
          <div className="cw-plan-grid">
            {roles.map((r) => {
              const perms = rolePermissions[r] || [];
              return (
                <div key={r} className={`cw-plan-card ${r === "super_admin" ? "is-featured" : ""}`}>
                  <div className="cw-plan-card-head">
                    <div>
                      <div style={{ fontWeight: "var(--weight-bold)", fontSize: "var(--text-lg)", color: "var(--text-heading)" }}>
                        {formatRoleLabel(r)}
                      </div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                        {activeCountsByRole.get(r) ?? 0} active members
                      </div>
                    </div>
                    <StatusBadge tone="brand" value={`${perms.length} perms`} />
                  </div>
                  <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                    {ROLE_DESCRIPTIONS[r]}
                  </p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {perms.map((p) => (
                      <span key={p} className="cw-badge cw-badge-neutral">{formatPermissionLabel(p)}</span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tab === "admins" && (
          <DataTable
            ariaLabel="Administrator members"
            columns={memberColumns}
            rows={members}
            rowKey={(m) => m.user_id}
            loading={loading}
            empty={<EmptyState icon={<ShieldCheck size={20} />} title="No administrators found" description="Add an existing CoWatch account to grant admin access." />}
          />
        )}

        {tab === "permissions" && (
          <ChartContainer title="Full Role Permission Matrix" subtitle="Server-enforced capabilities by administrator role">
            {loading && !data ? <Skeleton height={220} /> : renderPermissionMatrix()}
          </ChartContainer>
        )}

        {tab === "policies" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <ChartContainer
              title="Configurable Access Policies"
              subtitle="Changes apply immediately across the admin panel"
              actions={
                <Button size="sm" variant="primary" loading={policySaving} onClick={() => void savePolicies()}>
                  Save Policies
                </Button>
              }
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
                <div className="cw-service-row">
                  <div>
                    <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
                      Require Reason for Sensitive Actions
                    </div>
                    <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                      Ask administrators to include a reason when changing access or restrictions.
                    </div>
                  </div>
                  <Switch
                    checked={policyRequireReason}
                    onChange={(next) => {
                      setPolicyRequireReason(next);
                      void savePolicies({ requireReason: next });
                    }}
                    label=""
                  />
                </div>
                <FormField label="Max Concurrent Admin Sessions (per account)" htmlFor="ac-max-sessions">
                  <TextInput
                    id="ac-max-sessions"
                    type="number"
                    min={1}
                    max={20}
                    value={policyMaxSessions}
                    onChange={(e) => setPolicyMaxSessions(e.target.value)}
                    style={{ maxWidth: 160 }}
                  />
                </FormField>
                <FormField label="Optional IP Allowlist (one IP address per line, blank allows all)" htmlFor="ac-ip-allowlist">
                  <Textarea
                    id="ac-ip-allowlist"
                    rows={3}
                    placeholder="Leave empty to allow sign-in from any network"
                    value={policyIpText}
                    onChange={(e) => setPolicyIpText(e.target.value)}
                  />
                </FormField>
              </div>
            </ChartContainer>

            <div className="cw-plan-grid">
              {policies.map((p) => (
                <div key={p.id} className="cw-plan-card">
                  <div className="cw-plan-card-head">
                    <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>{p.label}</div>
                    <StatusBadge tone="success" value="active" label="Enforced" />
                  </div>
                  <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                    {p.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "sessions" && (
          <DataTable
            ariaLabel="Active admin sessions"
            columns={sessionColumns}
            rows={sessions}
            rowKey={(s) => s.id}
            loading={loading}
            empty={<EmptyState icon={<Monitor size={20} />} title="No active admin sessions" description="Currently signed-in admin browsers will appear here." />}
          />
        )}
      </div>

      <Modal
        open={showGrant}
        title="Add Administrator"
        onClose={() => updateParams({ modal: null })}
        footer={
          <FormActions>
            <Button variant="secondary" onClick={() => updateParams({ modal: null })}>Cancel</Button>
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
              placeholder="member@example.com"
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
        title="Confirm Role Change"
        description={
          pendingRoleChange
            ? `Change ${pendingRoleChange.member.email || "this administrator"} from ${formatRoleLabel(pendingRoleChange.member.role)} to ${formatRoleLabel(pendingRoleChange.nextRole)}?`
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
            ? `Immediately remove admin access for ${pendingRevoke.email || "this administrator"}?`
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

      <ConfirmationDialog
        open={Boolean(pendingSessionRevoke)}
        tier="reversible"
        destructive
        title="Sign Out Session"
        description={
          pendingSessionRevoke
            ? `End the active session for ${pendingSessionRevoke.display_name || pendingSessionRevoke.email || "this administrator"}?`
            : ""
        }
        confirmLabel="Sign Out"
        onCancel={() => setPendingSessionRevoke(null)}
        onConfirm={() => {
          if (!pendingSessionRevoke) return;
          const target = pendingSessionRevoke;
          setPendingSessionRevoke(null);
          void revokeSession(target.id);
        }}
      />
    </div>
  );
};
