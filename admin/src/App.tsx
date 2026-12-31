import React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { Layout } from "./components/Layout";
import { PermissionNotice } from "./components/Ui";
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

const Protected: React.FC<{ perm: AdminPermission; label: string; children: React.ReactElement }> = ({
  perm,
  label,
  children,
}) => {
  const { hasPermission } = useAuth();
  if (!hasPermission(perm)) return <PermissionNotice label={label} />;
  return children;
};

export const App: React.FC = () => {
  const { loading, principal, isDenied, authError, signOut } = useAuth();

  if (loading) {
    return (
      <div className="center-screen">
        <div className="card" style={{ minWidth: 260, textAlign: "center" }}>
          Verifying administrator session...
        </div>
      </div>
    );
  }

  if (isDenied) {
    return (
      <div className="center-screen">
        <div className="login-card" style={{ textAlign: "center" }}>
          <h2 style={{ marginTop: 0 }}>Access Denied</h2>
          <p style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            {authError || "Your account does not have active administrator privileges."}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void signOut()}>
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (!principal) {
    return <LoginPage />;
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Protected perm="overview:read" label="Overview"><OverviewPage /></Protected>} />
        <Route path="/users" element={<Protected perm="users:read" label="Users"><UsersPage /></Protected>} />
        <Route path="/rooms" element={<Protected perm="rooms:read" label="Rooms"><RoomsPage /></Protected>} />
        <Route path="/moderation" element={<Protected perm="moderation:read" label="Moderation"><ModerationPage /></Protected>} />
        <Route path="/subscriptions" element={<Protected perm="subscriptions:read" label="Subscriptions"><SubscriptionsPage /></Protected>} />
        <Route path="/notifications" element={<Protected perm="announcements:read" label="Notifications"><NotificationsPage /></Protected>} />
        <Route path="/emails" element={<Protected perm="emails:read" label="Email Operations"><EmailsPage /></Protected>} />
        <Route path="/system" element={<Protected perm="system:read" label="System Health"><SystemPage /></Protected>} />
        <Route path="/audit-logs" element={<Protected perm="audit:read" label="Audit Logs"><AuditLogsPage /></Protected>} />
        <Route path="/access" element={<Protected perm="access:manage" label="Access Control"><AccessControlPage /></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
};
