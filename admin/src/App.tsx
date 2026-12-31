import React, { useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Monitor, Moon, Sun } from "lucide-react";
import { useAuth } from "./context/AuthContext";
import { useTheme, type ThemePreference } from "./theme/ThemeContext";
import { AdminApplicationShell } from "./layouts";
import { AdminProfileMenu, Breadcrumbs, NotificationMenu, PageHeader } from "./components/navigation";
import { Button, SegmentedControl } from "./components/ui/index";
import { EmptyState, DataSummary, SearchInput, StatusBadge } from "./components/data-display";
import { Alert, ConfirmationDialog, LoadingIndicator, Modal, ToastProvider } from "./components/feedback";
import { PermissionGate } from "./components/operational";
import { buildAdminNavEntries, buildSearchDestinations, formatRoleLabel } from "./lib/permissions";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { UsersPage } from "./pages/UsersPage";
import { RoomsPage } from "./pages/RoomsPage";
import { ModerationPage } from "./pages/ModerationPage";
import { SubscriptionsPage } from "./pages/SubscriptionsPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { EmailsPage } from "./pages/EmailsPage";
import { SystemPage } from "./pages/SystemPage";
import { AuditLogsPage } from "./pages/AuditLogsPage";
import { AccessControlPage } from "./pages/AccessControlPage";
import type { AdminPermission } from "./types";

const AnalyticsFoundationPage: React.FC = () => (
  <div>
    <PageHeader
      title="Analytics"
      subtitle="Historical platform metrics and rollups"
      breadcrumbs={<Breadcrumbs items={[{ label: "Analytics" }]} />}
    />
    <div className="cw-card">
      <EmptyState
        title="Historical analytics rollups are not connected yet"
        description="Per the foundation scope, no placeholder charts or fabricated metrics are shown. Analytics views will connect to verified PostgreSQL rollups and Redis time-series data in a later phase."
      />
    </div>
  </div>
);

const AccountSettingsPage: React.FC<{ onRequestSignOut: () => void }> = ({ onRequestSignOut }) => {
  const { principal } = useAuth();
  const { preference, setPreference } = useTheme();
  if (!principal) return null;

  return (
    <div style={{ maxWidth: "var(--form-max)" }}>
      <PageHeader
        title="Account Settings"
        subtitle="Administrator identity, granted permissions, and appearance"
        breadcrumbs={<Breadcrumbs items={[{ label: "Account" }, { label: "Settings" }]} />}
      />
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
        <section className="cw-card">
          <h3 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
            Identity & Access
          </h3>
          <DataSummary
            items={[
              { label: "Email", value: <span className="cw-mono">{principal.email}</span> },
              { label: "Display Name", value: principal.displayName || "—" },
              { label: "Role", value: <StatusBadge value={principal.role} label={formatRoleLabel(principal.role)} /> },
              {
                label: "Granted Permissions",
                value: (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)" }}>
                    {principal.permissions.map((p) => (
                      <span key={p} className="cw-badge cw-badge-neutral cw-mono">
                        {p}
                      </span>
                    ))}
                  </div>
                ),
              },
            ]}
          />
        </section>

        <section className="cw-card">
          <h3 style={{ margin: "0 0 var(--space-3)", fontSize: "var(--text-md)", color: "var(--text-heading)" }}>
            Appearance
          </h3>
          <SegmentedControl<ThemePreference>
            ariaLabel="Theme preference"
            value={preference}
            onChange={setPreference}
            options={[
              { value: "light", label: "Light", icon: <Sun size={14} /> },
              { value: "dark", label: "Dark", icon: <Moon size={14} /> },
              { value: "system", label: "System", icon: <Monitor size={14} /> },
            ]}
          />
        </section>

        <section className="cw-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-3)" }}>
          <div>
            <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>Session</div>
            <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
              Sign out from the CoWatch Admin Panel on this browser.
            </div>
          </div>
          <Button variant="danger-subtle" onClick={onRequestSignOut}>
            Sign Out
          </Button>
        </section>
      </div>
    </div>
  );
};

const Protected: React.FC<{ perm: AdminPermission; label: string; children: React.ReactElement }> = ({
  perm,
  label,
  children,
}) => {
  const { principal } = useAuth();
  return (
    <PermissionGate
      permission={perm}
      grantedPermissions={principal?.permissions ?? []}
      fallback={
        <div className="cw-card">
          <Alert tone="warning" title="Permission denied">
            Your role does not grant <span className="cw-mono">{perm}</span> required to view {label}.
          </Alert>
        </div>
      }
    >
      {children}
    </PermissionGate>
  );
};

const AdminAppContent: React.FC = () => {
  const { loading, principal, isDenied, authError, signOut } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [logoutOpen, setLogoutOpen] = useState(false);

  const navEntries = useMemo(
    () => (principal ? buildAdminNavEntries(principal.permissions) : []),
    [principal],
  );
  const searchDestinations = useMemo(
    () => (principal ? buildSearchDestinations(principal.permissions) : []),
    [principal],
  );
  const filteredDestinations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return searchDestinations;
    return searchDestinations.filter((d) => d.label.toLowerCase().includes(q) || d.to.toLowerCase().includes(q));
  }, [searchDestinations, searchQuery]);

  useEffect(() => {
    if (!principal) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [principal]);

  if (loading) {
    return (
      <div className="cw-auth-screen">
        <div className="cw-auth-card" style={{ textAlign: "center" }}>
          <LoadingIndicator label="Verifying administrator session..." />
        </div>
      </div>
    );
  }

  if (isDenied) {
    return (
      <div className="cw-auth-screen">
        <div className="cw-auth-card" style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          <h2 style={{ margin: 0, color: "var(--text-heading)" }}>Access Denied</h2>
          <Alert tone="danger">
            {authError || "Your account does not have active administrator privileges."}
          </Alert>
          <Button variant="primary" onClick={() => void signOut()}>
            Sign Out
          </Button>
        </div>
      </div>
    );
  }

  if (!principal) {
    return <LoginPage />;
  }

  const environmentLabel = import.meta.env.MODE === "production" ? "PROD" : "DEV";

  return (
    <>
      <AdminApplicationShell
        environment={environmentLabel}
        navEntries={navEntries}
        activePath={location.pathname}
        onNavigate={(to) => navigate(to)}
        onOpenSearch={() => setSearchOpen(true)}
        notifications={
          <NotificationMenu
            healthState="unknown"
            onViewHealth={
              principal.permissions.includes("system:read") ? () => navigate("/system") : undefined
            }
          />
        }
        profileMenu={
          <AdminProfileMenu
            name={principal.displayName || principal.email}
            email={principal.email}
            role={formatRoleLabel(principal.role)}
            themePreference={preference}
            onThemeChange={setPreference}
            onOpenAccount={() => navigate("/account")}
            onSignOut={() => setLogoutOpen(true)}
          />
        }
      >
        <Routes>
          <Route path="/" element={<Protected perm="overview:read" label="Overview"><OverviewPage /></Protected>} />
          <Route path="/users" element={<Protected perm="users:read" label="Users"><UsersPage /></Protected>} />
          <Route path="/rooms" element={<Protected perm="rooms:read" label="Rooms"><RoomsPage /></Protected>} />
          <Route path="/moderation" element={<Protected perm="moderation:read" label="Moderation"><ModerationPage /></Protected>} />
          <Route path="/analytics" element={<AnalyticsFoundationPage />} />
          <Route path="/subscriptions" element={<Protected perm="subscriptions:read" label="Subscriptions"><SubscriptionsPage /></Protected>} />
          <Route path="/notifications" element={<Protected perm="announcements:read" label="Notifications"><NotificationsPage /></Protected>} />
          <Route path="/emails" element={<Protected perm="emails:read" label="Email Operations"><EmailsPage /></Protected>} />
          <Route path="/system" element={<Protected perm="system:read" label="System Health"><SystemPage /></Protected>} />
          <Route path="/audit-logs" element={<Protected perm="audit:read" label="Audit Logs"><AuditLogsPage /></Protected>} />
          <Route path="/access" element={<Protected perm="access:manage" label="Access Control"><AccessControlPage /></Protected>} />
          <Route path="/account" element={<AccountSettingsPage onRequestSignOut={() => setLogoutOpen(true)} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AdminApplicationShell>

      <Modal
        open={searchOpen}
        title="Quick Navigation"
        onClose={() => {
          setSearchOpen(false);
          setSearchQuery("");
        }}
        maxWidth={460}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Jump to a section..."
            ariaLabel="Jump to admin section"
          />
          {filteredDestinations.length === 0 ? (
            <EmptyState title="No matching destinations" />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {filteredDestinations.map((dest) => (
                <button
                  key={dest.id}
                  type="button"
                  className="cw-menu-item"
                  onClick={() => {
                    navigate(dest.to);
                    setSearchOpen(false);
                    setSearchQuery("");
                  }}
                >
                  <span>{dest.label}</span>
                  <span className="cw-mono" style={{ marginLeft: "auto", color: "var(--text-muted)", fontSize: "var(--text-xs)" }}>
                    {dest.to}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <ConfirmationDialog
        open={logoutOpen}
        tier="reversible"
        title="Sign out of CoWatch Admin?"
        description="You will need to authenticate again to access administrative controls."
        confirmLabel="Sign Out"
        destructive={false}
        onCancel={() => setLogoutOpen(false)}
        onConfirm={() => {
          setLogoutOpen(false);
          void signOut();
        }}
      />
    </>
  );
};

export const App: React.FC = () => (
  <ToastProvider>
    <AdminAppContent />
  </ToastProvider>
);
