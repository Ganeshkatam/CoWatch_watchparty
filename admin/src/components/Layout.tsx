import React from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  Bell,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Mail,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Tv,
  Users,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import type { AdminPermission } from "../types";

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  perm: AdminPermission;
}

const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Overview", icon: <LayoutDashboard size={16} />, perm: "overview:read" },
  { to: "/users", label: "Users", icon: <Users size={16} />, perm: "users:read" },
  { to: "/rooms", label: "Rooms", icon: <Tv size={16} />, perm: "rooms:read" },
  { to: "/moderation", label: "Moderation", icon: <ShieldAlert size={16} />, perm: "moderation:read" },
  { to: "/subscriptions", label: "Subscriptions", icon: <CreditCard size={16} />, perm: "subscriptions:read" },
  { to: "/notifications", label: "Notifications", icon: <Bell size={16} />, perm: "announcements:read" },
  { to: "/emails", label: "Email Operations", icon: <Mail size={16} />, perm: "emails:read" },
  { to: "/system", label: "System Health", icon: <Activity size={16} />, perm: "system:read" },
  { to: "/audit-logs", label: "Audit Logs", icon: <ScrollText size={16} />, perm: "audit:read" },
  { to: "/access", label: "Access Control", icon: <ShieldCheck size={16} />, perm: "access:manage" },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { principal, hasPermission, signOut } = useAuth();
  const visibleItems = NAV_ITEMS.filter((item) => hasPermission(item.perm));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">CW</div>
          <div>
            <div className="brand-title">CoWatch Admin</div>
            <div className="brand-sub">Platform Operations</div>
          </div>
        </div>

        <nav className="nav-list">
          {visibleItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="principal-card">
            <div className="principal-email" title={principal?.email || ""}>
              {principal?.displayName || principal?.email}
            </div>
            <div style={{ marginTop: 4 }}>
              <span className="badge badge-accent">{principal?.role}</span>
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void signOut()}>
            <LogOut size={14} />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="main">{children}</main>
    </div>
  );
};
