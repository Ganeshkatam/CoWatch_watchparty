import React from "react";
import {
  Activity,
  BarChart2,
  CreditCard,
  Home,
  LayoutGrid,
  Mail,
  ScrollText,
  Settings,
  ShieldCheck,
  Tv,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { AdminPermission, AdminRole } from "../types";
import type { NavLinkSpec, TopNavEntry } from "../components/navigation";

export interface RouteNavDescriptor {
  id: string;
  label: string;
  to: string;
  permission?: AdminPermission;
}

const ROLE_LABELS: Readonly<Record<AdminRole, string>> = {
  super_admin: "Super Administrator",
  moderator: "Moderator",
  support: "Support",
  analyst: "Read-only Analyst",
};

export function formatRoleLabel(role: AdminRole | string): string {
  return ROLE_LABELS[role as AdminRole] ?? role;
}

const PERMISSION_LABELS: Readonly<Record<AdminPermission, string>> = {
  "overview:read": "View Home & Analytics",
  "users:read": "View Users",
  "users:write": "Manage Users",
  "rooms:read": "View Rooms",
  "rooms:moderate": "Moderate Rooms",
  "moderation:read": "View Reports & Feedback",
  "moderation:write": "Manage Moderation",
  "subscriptions:read": "View Plans & Limits",
  "subscriptions:write": "Manage Plans & Limits",
  "announcements:read": "View Announcements",
  "announcements:write": "Send Announcements",
  "emails:read": "View Email Status",
  "emails:write": "Manage Email Queue",
  "system:read": "View System Health",
  "audit:read": "View Activity History",
  "access:manage": "Manage Team Access",
};

export function formatPermissionLabel(permission: AdminPermission | string): string {
  return PERMISSION_LABELS[permission as AdminPermission] ?? permission;
}

export function hasBackendPermission(
  granted: readonly AdminPermission[],
  permission: AdminPermission,
): boolean {
  return granted.includes(permission);
}

/**
 * Builds the documented 6-item horizontal primary navigation (Overview, Users, Rooms,
 * Moderation, Analytics, More) strictly from permissions returned by the backend.
 * Unauthorized items are excluded from render (presentation only — backend enforces RBAC).
 */
export function buildAdminNavEntries(granted: readonly AdminPermission[]): TopNavEntry[] {
  const can = (p: AdminPermission) => hasBackendPermission(granted, p);
  const icon = (Comp: LucideIcon) => React.createElement(Comp, { size: 15 });
  const entries: TopNavEntry[] = [];

  if (can("overview:read")) {
    entries.push({ kind: "link", id: "overview", label: "Home", to: "/", end: true, icon: icon(Home) });
  }
  if (can("users:read")) {
    entries.push({ kind: "link", id: "users", label: "Users", to: "/users", icon: icon(Users) });
  }
  if (can("rooms:read")) {
    entries.push({ kind: "link", id: "rooms", label: "Rooms", to: "/rooms", icon: icon(Tv) });
  }
  if (can("moderation:read")) {
    entries.push({ kind: "link", id: "moderation", label: "Moderation", to: "/moderation", icon: icon(ShieldCheck) });
  }
  if (can("overview:read") || can("system:read")) {
    entries.push({ kind: "link", id: "analytics", label: "Analytics", to: "/analytics", icon: icon(BarChart2) });
  }

  const moreItems: NavLinkSpec[] = [];
  if (can("subscriptions:read")) {
    moreItems.push({ id: "subscriptions", label: "Subscriptions", to: "/subscriptions", icon: icon(CreditCard) });
  }
  if (can("emails:read")) {
    moreItems.push({ id: "emails", label: "Email Operations", to: "/emails", icon: icon(Mail) });
  }
  if (can("system:read")) {
    moreItems.push({ id: "system", label: "System Operations", to: "/system", icon: icon(Activity) });
  }
  if (can("audit:read")) {
    moreItems.push({ id: "audit-logs", label: "Audit Logs", to: "/audit-logs", icon: icon(ScrollText) });
  }
  if (can("access:manage")) {
    moreItems.push({ id: "access", label: "Access Control", to: "/access", icon: icon(UserCog) });
    moreItems.push({ id: "settings", label: "Platform Settings", to: "/settings", icon: icon(Settings) });
  }

  if (moreItems.length > 0) {
    entries.push({ kind: "group", id: "more", label: "More", icon: icon(LayoutGrid), items: moreItems });
  }

  return entries;
}

/** Flat destination list for global quick-navigation search (Ctrl/Cmd+K). */
export function buildSearchDestinations(granted: readonly AdminPermission[]): RouteNavDescriptor[] {
  const entries = buildAdminNavEntries(granted);
  const flat: RouteNavDescriptor[] = [];
  for (const entry of entries) {
    if (entry.kind === "link") {
      flat.push({ id: entry.id, label: entry.label, to: entry.to });
    } else {
      for (const item of entry.items) {
        flat.push({ id: item.id, label: item.label, to: item.to });
      }
    }
  }
  if (hasBackendPermission(granted, "announcements:read") && !flat.some((d) => d.to === "/notifications")) {
    flat.push({ id: "notifications", label: "Notifications", to: "/notifications" });
  }
  // Personal account settings live under the Profile menu, always searchable for signed-in admins.
  if (!flat.some((d) => d.to === "/account")) {
    flat.push({ id: "account", label: "Account Settings", to: "/account" });
  }
  return flat;
}

export interface PasswordRuleResult {
  minLength: boolean;
  hasNumber: boolean;
  hasUppercase: boolean;
  hasSpecial: boolean;
  allValid: boolean;
}

export function evaluatePasswordRules(password: string): PasswordRuleResult {
  const minLength = password.length >= 8;
  const hasNumber = /\d/.test(password);
  const hasUppercase = /[A-Z]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  return {
    minLength,
    hasNumber,
    hasUppercase,
    hasSpecial,
    allValid: minLength && hasNumber && hasUppercase && hasSpecial,
  };
}
