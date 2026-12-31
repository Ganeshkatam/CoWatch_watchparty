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

export function hasBackendPermission(
  granted: readonly AdminPermission[],
  permission: AdminPermission,
): boolean {
  return granted.includes(permission);
}

/**
 * Builds the 6-item horizontal primary navigation (Overview, Users, Rooms,
 * Moderation, Analytics, More) strictly from permissions returned by the backend.
 * Unauthorized items are excluded from render (presentation only — backend enforces RBAC).
 */
export function buildAdminNavEntries(granted: readonly AdminPermission[]): TopNavEntry[] {
  const can = (p: AdminPermission) => hasBackendPermission(granted, p);
  const entries: TopNavEntry[] = [];

  if (can("overview:read")) {
    entries.push({ kind: "link", id: "overview", label: "Overview", to: "/", end: true });
  }
  if (can("users:read")) {
    entries.push({ kind: "link", id: "users", label: "Users", to: "/users" });
  }
  if (can("rooms:read")) {
    entries.push({ kind: "link", id: "rooms", label: "Rooms", to: "/rooms" });
  }
  if (can("moderation:read")) {
    entries.push({ kind: "link", id: "moderation", label: "Moderation", to: "/moderation" });
  }
  if (can("overview:read") || can("system:read")) {
    entries.push({ kind: "link", id: "analytics", label: "Analytics", to: "/analytics" });
  }

  const moreItems: NavLinkSpec[] = [];
  if (can("subscriptions:read")) {
    moreItems.push({ id: "subscriptions", label: "Subscriptions", to: "/subscriptions" });
  }
  if (can("announcements:read")) {
    moreItems.push({ id: "notifications", label: "Notifications", to: "/notifications" });
  }
  if (can("emails:read")) {
    moreItems.push({ id: "emails", label: "Email Operations", to: "/emails" });
  }
  if (can("system:read")) {
    moreItems.push({ id: "system", label: "System Health", to: "/system" });
  }
  if (can("audit:read")) {
    moreItems.push({ id: "audit-logs", label: "Audit Logs", to: "/audit-logs" });
  }
  if (can("access:manage")) {
    moreItems.push({ id: "access", label: "Access Control", to: "/access" });
  }
  moreItems.push({ id: "account", label: "Account Settings", to: "/account" });

  if (moreItems.length > 0) {
    entries.push({ kind: "group", id: "more", label: "More", items: moreItems });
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
