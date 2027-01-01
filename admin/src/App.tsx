import React, { useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  Bell,
  Download,
  Home,
  KeyRound,
  Mail,
  Monitor,
  Moon,
  Palette,
  ScrollText,
  Shield,
  Sliders,
  Sun,
} from "lucide-react";
import { useAuth } from "./context/AuthContext";
import { adminFetch, formatDate } from "./lib/api";
import { useTheme, type ThemePreference } from "./theme/ThemeContext";
import { AdminApplicationShell } from "./layouts";
import { AdminProfileMenu, Breadcrumbs, CommandPalette, NotificationMenu, PageHeader } from "./components/navigation";
import { Button, IconButton, SegmentedControl } from "./components/ui/index";
import { ChartContainer, DataSummary, EmptyState, StatusBadge } from "./components/data-display";
import { Alert, ConfirmationDialog, LoadingIndicator, Skeleton, ToastProvider, useToast } from "./components/feedback";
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
import type { AdminPermission, AdminSettingsPayload } from "./types";

type SettingsSection = "general" | "appearance" | "security" | "defaults" | "notifications" | "activity";

const SETTINGS_SECTIONS: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
  { id: "general", label: "General", icon: <Home size={15} /> },
  { id: "appearance", label: "Appearance", icon: <Palette size={15} /> },
  { id: "security", label: "Security & Sessions", icon: <Shield size={15} /> },
  { id: "defaults", label: "Room Defaults", icon: <Sliders size={15} /> },
  { id: "notifications", label: "Notifications & Email", icon: <Bell size={15} /> },
  { id: "activity", label: "Activity & Data", icon: <ScrollText size={15} /> },
];

const AccountSettingsPage: React.FC<{ onRequestSignOut: () => void }> = ({ onRequestSignOut }) => {
  const { principal, hasPermission } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const toast = useToast();
  const [section, setSection] = useState<SettingsSection>("general");
  const [settings, setSettings] = useState<AdminSettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadSettings = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch<AdminSettingsPayload>("/api/admin/settings");
      setSettings(res);
    } catch {
      setSettings(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  if (!principal) return null;

  const canReadSubs = hasPermission("subscriptions:read");
  const canReadEmails = hasPermission("emails:read");
  const canReadAudit = hasPermission("audit:read");
  const canReadSystem = hasPermission("system:read");
  const canManageAccess = hasPermission("access:manage");

  const revokeOwnSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      await adminFetch(`/api/admin/settings/sessions/${sessionId}`, { method: "DELETE" });
      toast.success("Session signed out.");
      await loadSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sign out session");
    } finally {
      setRevokingId(null);
    }
  };

  const exportSnapshot = () => {
    if (!settings) return;
    const blob = new Blob([JSON.stringify({
      exportedAt: new Date().toISOString(),
      platform: settings.platform,
      defaults: settings.defaults,
      status: settings.status,
      stats: settings.stats,
    }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cowatch-settings-snapshot.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success("Exported settings snapshot.");
  };

  return (
    <div>
      <PageHeader
        title="Settings"
        subtitle="Manage your preferences, security, platform defaults, and live status."
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Settings" }]} />}
        actions={
          <>
            <Button size="sm" variant="secondary" leftIcon={<Download size={14} />} onClick={exportSnapshot} disabled={!settings}>
              Export Snapshot
            </Button>
            <Button size="sm" variant="danger-subtle" onClick={onRequestSignOut}>
              Sign Out
            </Button>
          </>
        }
      />

      <div className="cw-settings-shell">
        <nav className="cw-settings-nav" aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`cw-settings-nav-item ${section === item.id ? "is-active" : ""}`}
              onClick={() => setSection(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          {section === "general" && (
            <>
              <div className="cw-grid-2-1">
                <ChartContainer title="Platform Information" subtitle="Live CoWatch configuration">
                  {loading && !settings ? (
                    <Skeleton height={150} />
                  ) : (
                    <DataSummary
                      items={[
                        { label: "Platform Name", value: settings?.platform.name ?? "CoWatch" },
                        { label: "Tagline", value: settings?.platform.tagline ?? "Watch Together, Anywhere" },
                        { label: "Web Address", value: settings?.platform.appUrl ?? "—" },
                        { label: "Default Language", value: settings?.platform.defaultLanguage ?? "English" },
                        { label: "Timezone", value: settings?.platform.timezone ?? "Asia/Kolkata" },
                      ]}
                    />
                  )}
                </ChartContainer>

                <ChartContainer title="Platform Status" subtitle="Current operating state">
                  <div className="cw-service-list">
                    <div className="cw-service-row">
                      <span>Email Service</span>
                      <StatusBadge
                        tone={settings?.status.emailServiceConfigured ? "success" : "warning"}
                        value={settings?.status.emailServiceConfigured ? "active" : "inactive"}
                        label={settings?.status.emailServiceConfigured ? "Connected" : "Not Set"}
                      />
                    </div>
                    <div className="cw-service-row">
                      <span>Video & Audio Relay</span>
                      <StatusBadge
                        tone={settings?.status.videoRelayConfigured ? "success" : "warning"}
                        value={settings?.status.videoRelayConfigured ? "active" : "inactive"}
                        label={settings?.status.videoRelayConfigured ? "Active" : "Direct Only"}
                      />
                    </div>
                    <div className="cw-service-row">
                      <span>Live Announcements</span>
                      <span className="cw-tabular" style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
                        {settings?.status.activeAnnouncements ?? 0}
                      </span>
                    </div>
                  </div>
                </ChartContainer>
              </div>

              <ChartContainer title="Your Account" subtitle="Identity and assigned permissions">
                <DataSummary
                  items={[
                    { label: "Display Name", value: principal.displayName || "—" },
                    { label: "Email", value: principal.email },
                    { label: "Role", value: <StatusBadge value={principal.role} label={formatRoleLabel(principal.role)} /> },
                    {
                      label: "Allowed Actions",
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
              </ChartContainer>
            </>
          )}

          {section === "appearance" && (
            <ChartContainer title="Appearance" subtitle="Choose how the admin panel looks on this browser">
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
            </ChartContainer>
          )}

          {section === "security" && (
            <>
              <div className="cw-grid-2-1">
                <ChartContainer title="Two-Step Verification" subtitle="Protect your admin account with an authenticator app">
                  <div className="cw-service-list">
                    <div className="cw-service-row">
                      <span>Status</span>
                      <StatusBadge
                        tone={settings?.security.mfaEnrolled ? "success" : "warning"}
                        value={settings?.security.mfaEnrolled ? "verified" : "pending"}
                        label={settings?.security.mfaEnrolled ? "Enabled" : "Not Enabled"}
                      />
                    </div>
                    <div className="cw-service-row">
                      <span>Registered Devices</span>
                      <span className="cw-tabular">{settings?.security.mfaCount ?? 0}</span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                    <Button size="sm" variant="secondary" leftIcon={<KeyRound size={14} />} onClick={() => navigate("/setup-2fa")}>
                      Manage Authenticator
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => navigate("/recovery-codes")}>
                      Recovery Codes
                    </Button>
                  </div>
                </ChartContainer>

                <ChartContainer title="Session Control" subtitle="Quick actions for your browser session">
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                      Active admin sessions: <strong className="cw-tabular">{settings?.security.activeSessionsCount ?? 0}</strong>
                    </div>
                    <Button size="sm" variant="danger-subtle" onClick={onRequestSignOut}>
                      Sign Out This Browser
                    </Button>
                    {canManageAccess && (
                      <Button size="sm" variant="secondary" onClick={() => navigate("/access?tab=sessions")}>
                        View All Team Sessions
                      </Button>
                    )}
                  </div>
                </ChartContainer>
              </div>

              <ChartContainer title="Your Active Sessions" subtitle="Browsers currently signed in with your account">
                {(settings?.security.yourSessions.length ?? 0) === 0 ? (
                  <EmptyState title="No active sessions listed" description="Your current browser session will appear here." />
                ) : (
                  <div className="cw-activity-list">
                    {(settings?.security.yourSessions ?? []).map((s) => (
                      <div key={s.id} className="cw-activity-row">
                        <div>
                          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
                            {s.ip_address || "Active browser session"}
                          </div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                            Last active {formatDate(s.last_seen_at || s.created_at)}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="danger-subtle"
                          loading={revokingId === s.id}
                          onClick={() => void revokeOwnSession(s.id)}
                        >
                          Sign Out
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </ChartContainer>
            </>
          )}

          {section === "defaults" && (
            <ChartContainer
              title="Default Plan Limits"
              subtitle="Limits applied to new member accounts"
              actions={
                canReadSubs ? (
                  <Button size="sm" variant="secondary" onClick={() => navigate("/subscriptions?tab=plans")}>
                    Edit Plans
                  </Button>
                ) : undefined
              }
            >
              {settings?.defaults ? (
                <DataSummary
                  items={[
                    { label: "Default Plan", value: settings.defaults.planName },
                    { label: "Total Rooms", value: <span className="cw-tabular">{settings.defaults.maxTotalRooms}</span> },
                    { label: "Active Watch Rooms", value: <span className="cw-tabular">{settings.defaults.maxWatchRooms}</span> },
                    { label: "Saved Permanent Rooms", value: <span className="cw-tabular">{settings.defaults.maxPermanentRooms}</span> },
                    { label: "People per Room", value: <span className="cw-tabular">{settings.defaults.maxParticipants}</span> },
                    { label: "Max Room Duration", value: <span className="cw-tabular">{settings.defaults.maxDurationHours} hours</span> },
                  ]}
                />
              ) : (
                <EmptyState title="No default plan found" description="Set a default plan under Subscriptions." />
              )}
            </ChartContainer>
          )}

          {section === "notifications" && (
            <ChartContainer
              title="Notification & Email Types"
              subtitle="Active message templates supported by CoWatch"
              actions={
                canReadEmails ? (
                  <Button size="sm" variant="secondary" leftIcon={<Mail size={14} />} onClick={() => navigate("/emails")}>
                    Open Email Operations
                  </Button>
                ) : undefined
              }
            >
              {(settings?.notificationTypes.length ?? 0) === 0 ? (
                <EmptyState title="No message types listed" description="Notification types will appear once configured." />
              ) : (
                <div className="cw-service-list">
                  {(settings?.notificationTypes ?? []).map((t) => (
                    <div key={t.type} className="cw-service-row">
                      <div>
                        <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
                          {t.type.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                        </div>
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>
                          {t.description || "Platform notification"}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {t.email_eligible && <StatusBadge tone="success" value="Email" />}
                        {t.in_app_eligible && <StatusBadge tone="info" value="In-app" />}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </ChartContainer>
          )}

          {section === "activity" && (
            <ChartContainer title="Platform Overview & Shortcuts" subtitle="Live record counts and operational tools">
              <DataSummary
                items={[
                  { label: "Total Members", value: <span className="cw-tabular">{settings?.stats.totalUsers ?? 0}</span> },
                  { label: "Total Rooms", value: <span className="cw-tabular">{settings?.stats.totalRooms ?? 0}</span> },
                  { label: "Activity Log Entries", value: <span className="cw-tabular">{settings?.stats.totalAuditEvents ?? 0}</span> },
                  { label: "Notification Types", value: <span className="cw-tabular">{settings?.stats.notificationTypesCount ?? 0}</span> },
                ]}
              />
              <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
                {canReadAudit && (
                  <Button size="sm" variant="secondary" leftIcon={<ScrollText size={14} />} onClick={() => navigate("/audit-logs")}>
                    View Activity History
                  </Button>
                )}
                {canReadSystem && (
                  <Button size="sm" variant="secondary" leftIcon={<Activity size={14} />} onClick={() => navigate("/system")}>
                    System Operations
                  </Button>
                )}
                <Button size="sm" variant="ghost" leftIcon={<Download size={14} />} onClick={exportSnapshot} disabled={!settings}>
                  Export Snapshot
                </Button>
              </div>
            </ChartContainer>
          )}
        </div>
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
