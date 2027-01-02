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
  User,
} from "lucide-react";
import { useAuth } from "./context/AuthContext";
import { adminFetch, formatDate } from "./lib/api";
import { AdminRealtimeProvider, useAdminRealtime, useAdminRealtimeStatus } from "./lib/realtime";
import { useTheme, type ThemePreference } from "./theme/ThemeContext";
import { AdminApplicationShell } from "./layouts";
import { AdminProfileMenu, Breadcrumbs, CommandPalette, NotificationMenu, PageHeader } from "./components/navigation";
import { Button, IconButton, SegmentedControl } from "./components/ui/index";
import { ChartContainer, DataSummary, EmptyState, StatusBadge } from "./components/data-display";
import { Alert, ConfirmationDialog, LoadingIndicator, PageSkeleton, Skeleton, ToastProvider, useToast } from "./components/feedback";
import { Checkbox, FormField, Switch, TextInput } from "./components/forms";
import { AdminUpdateIndicator } from "./components/feedback/AdminUpdateIndicator";
import { PermissionGate } from "./components/operational";
import { buildAdminNavEntries, buildSearchDestinations, formatPermissionLabel, formatRoleLabel } from "./lib/permissions";
import { sanitizeAdminReturnTo } from "./lib/auth";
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
import type { AccountSettingsPayload, AdminPermission, PlatformSettingsConfig, PlatformSettingsPayload } from "./types";

type PlatformSettingsSection = "general" | "defaults" | "notifications" | "activity";
type AccountSettingsSection = "profile" | "appearance" | "security";

const PLATFORM_SETTINGS_SECTIONS: Array<{ id: PlatformSettingsSection; label: string; icon: React.ReactNode }> = [
  { id: "general", label: "General", icon: <Home size={15} /> },
  { id: "defaults", label: "Room Defaults", icon: <Sliders size={15} /> },
  { id: "notifications", label: "Notifications & Email", icon: <Bell size={15} /> },
  { id: "activity", label: "Activity & Data", icon: <ScrollText size={15} /> },
];

const ACCOUNT_SETTINGS_SECTIONS: Array<{ id: AccountSettingsSection; label: string; icon: React.ReactNode }> = [
  { id: "profile", label: "Profile", icon: <User size={15} /> },
  { id: "appearance", label: "Appearance", icon: <Palette size={15} /> },
  { id: "security", label: "Security & Sessions", icon: <Shield size={15} /> },
];

/**
 * Platform-wide settings (Super Admin / access:manage only).
 * Completely isolated from personal profile, theme, and session preferences.
 */
const PlatformSettingsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [section, setSection] = useState<PlatformSettingsSection>("general");
  const [settings, setSettings] = useState<PlatformSettingsPayload | null>(null);
  const [draft, setDraft] = useState<PlatformSettingsConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const loadSettings = React.useCallback(async (keepDraft = false) => {
    try {
      const res = await adminFetch<PlatformSettingsPayload>("/api/admin/settings");
      setSettings(res);
      if (res.config && !keepDraft) {
        setDraft(res.config);
      }
    } catch {
      // ignore transient errors on live refresh
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings(false);
  }, [loadSettings]);

  const dirty = useMemo(() => {
    if (!draft || !settings?.config) return false;
    return JSON.stringify(draft) !== JSON.stringify(settings.config);
  }, [draft, settings?.config]);

  useAdminRealtime(["settings", "subscriptions", "notifications"], () => {
    void loadSettings(dirty);
  });

  const canReadSubs = hasPermission("subscriptions:read");
  const canReadEmails = hasPermission("emails:read");
  const canReadAudit = hasPermission("audit:read");
  const canReadSystem = hasPermission("system:read");

  const saveSettings = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await adminFetch<{ config: PlatformSettingsConfig }>("/api/admin/settings", {
        method: "PUT",
        body: {
          platform_name: draft.platform_name,
          platform_tagline: draft.platform_tagline,
          support_email: draft.support_email,
          default_language: draft.default_language,
          timezone: draft.timezone,
          maintenance_mode: draft.maintenance_mode,
          allow_new_registrations: draft.allow_new_registrations,
          allow_room_creation: draft.allow_room_creation,
          allow_public_rooms: draft.allow_public_rooms,
          max_upload_size_mb: Number(draft.max_upload_size_mb),
          allow_youtube: draft.allow_youtube,
          allow_direct_links: draft.allow_direct_links,
          allow_file_uploads: draft.allow_file_uploads,
          enable_room_chat: draft.enable_room_chat,
          enable_reactions: draft.enable_reactions,
        },
      });
      setDraft(res.config);
      setSettings((prev) => (prev ? { ...prev, config: res.config } : prev));
      toast.success("Platform settings saved and applied live.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  };

  const resetSettings = async () => {
    setResetOpen(false);
    setSaving(true);
    try {
      const res = await adminFetch<{ config: PlatformSettingsConfig }>("/api/admin/settings/reset", { method: "POST" });
      setDraft(res.config);
      setSettings((prev) => (prev ? { ...prev, config: res.config } : prev));
      toast.success("Settings restored to defaults.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reset settings");
    } finally {
      setSaving(false);
    }
  };

  const exportSnapshot = () => {
    if (!settings) return;
    const blob = new Blob([JSON.stringify({
      exportedAt: new Date().toISOString(),
      config: draft ?? settings.config,
      defaults: settings.defaults,
      status: settings.status,
      stats: settings.stats,
    }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cowatch-platform-settings.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success("Exported platform settings snapshot.");
  };

  return (
    <div>
      <PageHeader
        title="Platform Settings"
        subtitle="Configure CoWatch platform behavior, availability, media rules, and defaults."
        breadcrumbs={<Breadcrumbs items={[{ label: "More" }, { label: "Platform Settings" }]} />}
        actions={
          <>
            {dirty && (
              <Button size="sm" variant="secondary" onClick={() => setDraft(settings?.config ?? null)}>
                Discard Changes
              </Button>
            )}
            <Button size="sm" variant="primary" loading={saving} disabled={!dirty || !draft} onClick={() => void saveSettings()}>
              Save Changes
            </Button>
            <Button size="sm" variant="secondary" leftIcon={<Download size={14} />} onClick={exportSnapshot} disabled={!settings}>
              Export
            </Button>
          </>
        }
      />

      <div className="cw-settings-shell">
        <nav className="cw-settings-nav" aria-label="Platform settings sections">
          {PLATFORM_SETTINGS_SECTIONS.map((item) => (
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
                <ChartContainer title="Platform Information" subtitle="Shown across CoWatch and member emails">
                  {loading && !draft ? (
                    <Skeleton height={180} />
                  ) : draft ? (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-3)" }}>
                      <FormField label="Platform Name" htmlFor="st-name">
                        <TextInput
                          id="st-name"
                          value={draft.platform_name}
                          onChange={(e) => setDraft({ ...draft, platform_name: e.target.value })}
                        />
                      </FormField>
                      <FormField label="Platform Tagline" htmlFor="st-tagline">
                        <TextInput
                          id="st-tagline"
                          value={draft.platform_tagline}
                          onChange={(e) => setDraft({ ...draft, platform_tagline: e.target.value })}
                        />
                      </FormField>
                      <FormField label="Support Email" htmlFor="st-email">
                        <TextInput
                          id="st-email"
                          type="email"
                          value={draft.support_email}
                          onChange={(e) => setDraft({ ...draft, support_email: e.target.value })}
                        />
                      </FormField>
                      <FormField label="Web Address" htmlFor="st-url">
                        <TextInput id="st-url" value={settings?.platform.appUrl ?? ""} disabled />
                      </FormField>
                    </div>
                  ) : null}
                </ChartContainer>

                <ChartContainer
                  title="Platform Status"
                  subtitle="Enforced live on sign-ups and rooms"
                  actions={
                    <StatusBadge
                      tone={draft?.maintenance_mode ? "warning" : "success"}
                      value={draft?.maintenance_mode ? "maintenance" : "active"}
                      label={draft?.maintenance_mode ? "Maintenance" : "Operational"}
                    />
                  }
                >
                  {loading && !draft ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                      <Skeleton height={28} />
                      <Skeleton height={28} />
                      <Skeleton height={28} />
                      <Skeleton height={28} />
                    </div>
                  ) : draft ? (
                    <div className="cw-service-list">
                      <div className="cw-service-row">
                        <div>
                          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>Maintenance Mode</div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Temporarily pause sign-ups & new rooms</div>
                        </div>
                        <Switch
                          checked={draft.maintenance_mode}
                          onChange={(checked) => setDraft({ ...draft, maintenance_mode: checked })}
                          label=""
                        />
                      </div>
                      <div className="cw-service-row">
                        <div>
                          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>New Registrations</div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Allow new member sign-ups</div>
                        </div>
                        <Switch
                          checked={draft.allow_new_registrations}
                          onChange={(checked) => setDraft({ ...draft, allow_new_registrations: checked })}
                          label=""
                        />
                      </div>
                      <div className="cw-service-row">
                        <div>
                          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>Room Creation</div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Allow hosts to start rooms</div>
                        </div>
                        <Switch
                          checked={draft.allow_room_creation}
                          onChange={(checked) => setDraft({ ...draft, allow_room_creation: checked })}
                          label=""
                        />
                      </div>
                      <div className="cw-service-row">
                        <div>
                          <div style={{ fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>Public Rooms</div>
                          <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Allow open discoverable rooms</div>
                        </div>
                        <Switch
                          checked={draft.allow_public_rooms}
                          onChange={(checked) => setDraft({ ...draft, allow_public_rooms: checked })}
                          label=""
                        />
                      </div>
                    </div>
                  ) : null}
                </ChartContainer>
              </div>

              {draft && (
                <div className="cw-grid-3">
                  <ChartContainer title="Allowed Media & Uploads" subtitle="Enforced live inside rooms and uploads">
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <Checkbox
                        id="st-yt"
                        label="YouTube links"
                        checked={draft.allow_youtube}
                        onChange={(e) => setDraft({ ...draft, allow_youtube: e.target.checked })}
                      />
                      <Checkbox
                        id="st-direct"
                        label="Direct video links"
                        checked={draft.allow_direct_links}
                        onChange={(e) => setDraft({ ...draft, allow_direct_links: e.target.checked })}
                      />
                      <Checkbox
                        id="st-file"
                        label="Image uploads (avatars & room covers)"
                        checked={draft.allow_file_uploads}
                        onChange={(e) => setDraft({ ...draft, allow_file_uploads: e.target.checked })}
                      />
                    </div>
                  </ChartContainer>

                  <ChartContainer title="Features" subtitle="Toggle room capabilities">
                    <div className="cw-service-list">
                      <div className="cw-service-row">
                        <span>Room Chat</span>
                        <Switch
                          checked={draft.enable_room_chat}
                          onChange={(checked) => setDraft({ ...draft, enable_room_chat: checked })}
                          label=""
                        />
                      </div>
                      <div className="cw-service-row">
                        <span>Reactions & Presence</span>
                        <Switch
                          checked={draft.enable_reactions}
                          onChange={(checked) => setDraft({ ...draft, enable_reactions: checked })}
                          label=""
                        />
                      </div>
                    </div>
                  </ChartContainer>

                  <ChartContainer title="Quick Actions" subtitle="Manage platform configuration">
                    <div className="cw-quick-actions">
                      <button type="button" className="cw-quick-action" onClick={exportSnapshot} disabled={!settings}>
                        <span>Export Settings</span>
                      </button>
                      <button type="button" className="cw-quick-action" onClick={() => setResetOpen(true)}>
                        <span>Reset to Defaults</span>
                      </button>
                      {canReadAudit && (
                        <button type="button" className="cw-quick-action" onClick={() => navigate("/audit-logs")}>
                          <span>View Change History</span>
                        </button>
                      )}
                    </div>
                  </ChartContainer>
                </div>
              )}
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
              {loading && !settings ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} height={22} />
                  ))}
                </div>
              ) : settings?.defaults ? (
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
              {loading && !settings ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} height={36} />
                  ))}
                </div>
              ) : (settings?.notificationTypes.length ?? 0) === 0 ? (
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
              {loading && !settings ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} height={22} />
                  ))}
                </div>
              ) : (
                <DataSummary
                  items={[
                    { label: "Total Members", value: <span className="cw-tabular">{settings?.stats.totalUsers ?? 0}</span> },
                    { label: "Total Rooms", value: <span className="cw-tabular">{settings?.stats.totalRooms ?? 0}</span> },
                    { label: "Activity Log Entries", value: <span className="cw-tabular">{settings?.stats.totalAuditEvents ?? 0}</span> },
                    { label: "Notification Types", value: <span className="cw-tabular">{settings?.stats.notificationTypesCount ?? 0}</span> },
                  ]}
                />
              )}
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

      <ConfirmationDialog
        open={resetOpen}
        tier="reversible"
        title="Reset Platform Settings to Defaults?"
        description="Restore platform name, status switches, media rules, and feature flags back to default values?"
        confirmLabel="Reset Settings"
        onCancel={() => setResetOpen(false)}
        onConfirm={() => void resetSettings()}
      />
    </div>
  );
};

/**
 * Personal admin account preferences (accessible to every signed-in admin).
 * Completely isolated from platform-wide configuration.
 */
const AccountSettingsPage: React.FC<{ onRequestSignOut: () => void }> = ({ onRequestSignOut }) => {
  const { principal } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const toast = useToast();
  const [section, setSection] = useState<AccountSettingsSection>("profile");
  const [account, setAccount] = useState<AccountSettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadAccount = React.useCallback(async () => {
    try {
      const res = await adminFetch<AccountSettingsPayload>("/api/admin/account/settings");
      setAccount(res);
    } catch {
      // ignore transient errors on live refresh
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  useAdminRealtime(["access"], () => {
    void loadAccount();
  });

  if (!principal) return null;

  const revokeOwnSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      await adminFetch(`/api/admin/account/sessions/${sessionId}`, { method: "DELETE" });
      toast.success("Session signed out.");
      await loadAccount();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sign out session");
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Account Settings"
        subtitle="Manage your personal profile, appearance, two-step verification, and browser sessions."
        breadcrumbs={<Breadcrumbs items={[{ label: "Profile" }, { label: "Account Settings" }]} />}
      />

      <div className="cw-settings-shell">
        <nav className="cw-settings-nav" aria-label="Account settings sections">
          {ACCOUNT_SETTINGS_SECTIONS.map((item) => (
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
          {section === "profile" && (
            <ChartContainer title="Your Profile" subtitle="Details for the account signed in on this browser">
              <DataSummary
                items={[
                  { label: "Display Name", value: principal.displayName || "—" },
                  { label: "Email Address", value: principal.email },
                  { label: "Role", value: formatRoleLabel(principal.role) },
                  {
                    label: "Access Areas",
                    value: principal.permissions.length > 0
                      ? principal.permissions.map((p) => formatPermissionLabel(p)).join(" · ")
                      : "Standard access",
                  },
                ]}
              />
            </ChartContainer>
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
                <ChartContainer title="Two-Step Verification" subtitle="Protect your account with an authenticator app">
                  {loading && !account ? (
                    <Skeleton height={88} />
                  ) : (
                    <>
                      <div className="cw-service-list">
                        <div className="cw-service-row">
                          <span>Status</span>
                          <StatusBadge
                            tone={account?.security.mfaEnrolled ? "success" : "warning"}
                            value={account?.security.mfaEnrolled ? "verified" : "pending"}
                            label={account?.security.mfaEnrolled ? "Enabled" : "Not Enabled"}
                          />
                        </div>
                        <div className="cw-service-row">
                          <span>Registered Devices</span>
                          <span className="cw-tabular">{account?.security.mfaCount ?? 0}</span>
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
                    </>
                  )}
                </ChartContainer>

                <ChartContainer title="This Session" subtitle="Manage your current browser sign-in">
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}>
                      Your active sessions: <strong className="cw-tabular">{account?.security.activeSessionsCount ?? 0}</strong>
                    </div>
                    <Button size="sm" variant="danger-subtle" onClick={onRequestSignOut}>
                      Sign Out This Browser
                    </Button>
                  </div>
                </ChartContainer>
              </div>

              <ChartContainer title="Your Active Sessions" subtitle="Browsers currently signed in with your account">
                {loading && !account ? (
                  <Skeleton height={96} />
                ) : (account?.security.yourSessions.length ?? 0) === 0 ? (
                  <EmptyState title="No active sessions listed" description="Your current browser session will appear here." />
                ) : (
                  <div className="cw-activity-list">
                    {(account?.security.yourSessions ?? []).map((s) => (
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
  const { connected: realtimeConnected } = useAdminRealtimeStatus();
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
        <PageSkeleton kpis={4} />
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
    const next = sanitizeAdminReturnTo(new URLSearchParams(location.search).get("next"));
    return <SessionExpiredPage returnTo={next ?? undefined} />;
  }

  const normalizedPath = location.pathname.replace(/\/+$/, "") || "/";

  if (normalizedPath === "/login") {
    if (loading) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "grid",
            placeItems: "center",
            background: "var(--bg-canvas)",
            padding: "var(--space-4)",
          }}
        >
          <LoadingIndicator label="Checking your session..." />
        </div>
      );
    }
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

  return (
    <>
      <AdminApplicationShell
        navEntries={navEntries}
        activePath={location.pathname}
        onNavigate={(to) => navigate(to)}
        onOpenSearch={() => setSearchOpen(true)}
        notifications={
          <NotificationMenu
            healthState={realtimeConnected ? "healthy" : "degraded"}
            onViewHealth={
              principal.permissions.includes("system:read") ? () => navigate("/system") : undefined
            }
          />
        }
        themeToggle={
          <IconButton
            className="cw-header-icon-btn"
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
          <Route path="/settings" element={<Protected perm="access:manage" label="Platform Settings"><PlatformSettingsPage /></Protected>} />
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
    <AdminRealtimeProvider>
      <AdminAppContent />
      <AdminUpdateIndicator />
    </AdminRealtimeProvider>
  </ToastProvider>
);
