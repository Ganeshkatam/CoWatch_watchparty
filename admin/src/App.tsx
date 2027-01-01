import React, { useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Monitor, Moon, Sun } from "lucide-react";
import { useAuth } from "./context/AuthContext";
import { useTheme, type ThemePreference } from "./theme/ThemeContext";
import { AdminApplicationShell } from "./layouts";
import { AdminProfileMenu, Breadcrumbs, CommandPalette, NotificationMenu, PageHeader } from "./components/navigation";
import { Button, IconButton, SegmentedControl } from "./components/ui/index";
import { DataSummary, StatusBadge } from "./components/data-display";
import { Alert, ConfirmationDialog, LoadingIndicator, ToastProvider, useToast } from "./components/feedback";
import { AdminUpdateIndicator } from "./components/feedback/AdminUpdateIndicator";
import { PermissionGate } from "./components/operational";
import { buildAdminNavEntries, buildSearchDestinations, formatPermissionLabel, formatRoleLabel } from "./lib/permissions";
import { LoginPage } from "./pages/LoginPage";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { TwoFactorSetupPage } from "./pages/TwoFactorSetupPage";
import { TwoFactorVerifyPage } from "./pages/TwoFactorVerifyPage";
import { RecoveryCodesPage } from "./pages/RecoveryCodesPage";
import { AccessDeniedPage } from "./pages/AccessDeniedPage";
import { SessionExpiredPage } from "./pages/SessionExpiredPage";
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
import { AnalyticsPage } from "./pages/AnalyticsPage";
import type { AdminPermission } from "./types";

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
                label: "Access & Permissions",
                value: (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-1)" }}>
                    {principal.permissions.map((p) => (
                      <span key={p} className="cw-badge cw-badge-neutral">
                        {formatPermissionLabel(p)}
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
          <Alert tone="warning" title="Access restricted">
            You don&apos;t have access to view {label}. Ask a super admin if you need permission.
          </Alert>
        </div>
      }
    >
      {children}
    </PermissionGate>
  );
};

const PUBLIC_AUTH_PATHS = new Set([
  "/login",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/setup-2fa",
  "/verify-2fa",
  "/recovery-codes",
  "/session-expired",
  "/access-denied",
]);

const AdminAppContent: React.FC = () => {
  const { loading, principal, mfaPending, mfaEnrolled, isDenied, isRecovery, authError, signOut } = useAuth();
  const { preference, resolvedTheme, setPreference, toggleTheme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);

  const navEntries = useMemo(
    () => (principal ? buildAdminNavEntries(principal.permissions) : []),
    [principal],
  );
  const searchDestinations = useMemo(
    () => (principal ? buildSearchDestinations(principal.permissions) : []),
    [principal],
  );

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

  if (loading && !PUBLIC_AUTH_PATHS.has(location.pathname)) {
    return (
      <AdminApplicationShell navEntries={[]} activePath={location.pathname} onNavigate={(to) => navigate(to)}>
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--space-10) var(--space-4)" }}>
          <LoadingIndicator label="Loading..." />
        </div>
      </AdminApplicationShell>
    );
  }

  if (isRecovery || location.pathname === "/reset-password") {
    return <ResetPasswordPage />;
  }

  if (location.pathname === "/verify-email") {
    return <VerifyEmailPage />;
  }

  if (location.pathname === "/setup-2fa") {
    return <TwoFactorSetupPage />;
  }

  if (location.pathname === "/verify-2fa") {
    return <TwoFactorVerifyPage />;
  }

  if (location.pathname === "/recovery-codes") {
    return <RecoveryCodesPage />;
  }

  if (location.pathname === "/session-expired") {
    return <SessionExpiredPage />;
  }

  if (location.pathname === "/login") {
    if (principal && !mfaPending && !isDenied) {
      return <Navigate to="/" replace />;
    }
    return <LoginPage />;
  }

  if (location.pathname === "/forgot-password") {
    return <ForgotPasswordPage />;
  }

  if (isDenied || location.pathname === "/access-denied") {
    return (
      <AccessDeniedPage
        message={authError}
        onSignOut={isDenied ? () => void signOut() : undefined}
        showDashboard={!isDenied && Boolean(principal)}
      />
    );
  }

  if (mfaPending && location.pathname !== "/setup-2fa" && location.pathname !== "/verify-2fa" && location.pathname !== "/recovery-codes") {
    return <Navigate to={mfaEnrolled ? "/verify-2fa" : "/setup-2fa"} replace />;
  }

  if (!principal) {
    return (
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/setup-2fa" element={<TwoFactorSetupPage />} />
        <Route path="/verify-2fa" element={<TwoFactorVerifyPage />} />
        <Route path="/recovery-codes" element={<RecoveryCodesPage />} />
        <Route path="/session-expired" element={<SessionExpiredPage />} />
        <Route path="/access-denied" element={<AccessDeniedPage showDashboard={false} />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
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
        themeToggle={
          <IconButton
            label={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={toggleTheme}
          >
            {resolvedTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </IconButton>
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
          <Route path="/" element={<Protected perm="overview:read" label="Home"><OverviewPage /></Protected>} />
          <Route path="/users" element={<Protected perm="users:read" label="Users"><UsersPage /></Protected>} />
          <Route path="/users/:userId" element={<Protected perm="users:read" label="Users"><UsersPage /></Protected>} />
          <Route path="/rooms" element={<Protected perm="rooms:read" label="Rooms"><RoomsPage /></Protected>} />
          <Route path="/rooms/:roomId" element={<Protected perm="rooms:read" label="Rooms"><RoomsPage /></Protected>} />
          <Route path="/moderation" element={<Protected perm="moderation:read" label="Moderation"><ModerationPage /></Protected>} />
          <Route path="/moderation/:reportId" element={<Protected perm="moderation:read" label="Moderation"><ModerationPage /></Protected>} />
          <Route path="/analytics" element={<Protected perm="overview:read" label="Analytics"><AnalyticsPage /></Protected>} />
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

      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        items={searchDestinations.map((dest) => ({
          id: dest.id,
          label: dest.label,
          hint: dest.to,
          onSelect: () => navigate(dest.to),
        }))}
      />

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
          void signOut().then(() => {
            toast.info("You have been signed out.");
          });
        }}
      />
    </>
  );
};

export const App: React.FC = () => (
  <ToastProvider>
    <AdminAppContent />
    <AdminUpdateIndicator />
  </ToastProvider>
);
