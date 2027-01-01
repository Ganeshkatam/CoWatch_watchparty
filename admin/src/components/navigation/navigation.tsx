import React, { useEffect, useMemo, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { Bell, ChevronDown, ChevronRight, LogOut, Menu as MenuIcon, Moon, Search, Settings, Sun, Monitor } from "lucide-react";
import { useEnterAnimation } from "../../theme/motion";
import { Dropdown, IconButton, KeyboardShortcutHint } from "../ui/controls";
import { EmptyState, SearchInput } from "../data-display/dataDisplay";
import { Modal } from "../feedback/feedback";
import { Avatar } from "../data-display/dataDisplay";
import { HealthIndicator, type HealthState } from "../operational/operational";
import type { ThemePreference } from "../../theme/ThemeContext";

/* ── Navigation Types ────────────────────────────────────────────────────── */
export interface NavLinkSpec {
  id: string;
  label: string;
  to: string;
  end?: boolean;
  icon?: React.ReactNode;
}

export interface NavGroupSpec {
  id: string;
  label: string;
  icon?: React.ReactNode;
  items: NavLinkSpec[];
}

export type TopNavEntry =
  | ({ kind: "link" } & NavLinkSpec)
  | ({ kind: "group" } & NavGroupSpec);

/* ── NavigationItem & NavigationDropdown ─────────────────────────────────── */
export const NavigationItem: React.FC<{
  to: string;
  label: string;
  end?: boolean;
  icon?: React.ReactNode;
  onClick?: () => void;
}> = ({ to, label, end, icon, onClick }) => (
  <NavLink
    to={to}
    end={end}
    onClick={onClick}
    className={({ isActive }) => `cw-nav-item${isActive ? " is-active" : ""}`}
  >
    {icon && <span className="cw-nav-icon" aria-hidden="true">{icon}</span>}
    <span>{label}</span>
  </NavLink>
);

export const NavigationDropdown: React.FC<{
  label: string;
  icon?: React.ReactNode;
  active?: boolean;
  items: NavLinkSpec[];
  onNavigate?: (to: string) => void;
}> = ({ label, icon, active, items, onNavigate }) => (
  <Dropdown
    align="left"
    ariaLabel={`${label} menu`}
    trigger={({ open, toggle }) => (
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        className={`cw-nav-item${active ? " is-active" : ""}`}
        onClick={toggle}
      >
        {icon && <span className="cw-nav-icon" aria-hidden="true">{icon}</span>}
        <span>{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    )}
    items={items.map((item) => ({
      id: item.id,
      label: item.label,
      icon: item.icon,
      onSelect: () => onNavigate?.(item.to),
    }))}
  />
);

/* ── GlobalSearch, NotificationMenu, AdminProfileMenu ────────────────────── */
export const GlobalSearch: React.FC<{ onOpen: () => void }> = ({ onOpen }) => (
  <button
    type="button"
    className="cw-global-search"
    onClick={onOpen}
    aria-label="Open global search"
  >
    <span className="cw-global-search-lead">
      <Search size={14} aria-hidden="true" />
      <span className="cw-global-search-label">Search...</span>
    </span>
    <kbd className="cw-global-search-kbd">Ctrl K</kbd>
  </button>
);

export const NotificationMenu: React.FC<{
  unreadCount?: number;
  healthState?: HealthState;
  onViewHealth?: () => void;
  children?: React.ReactNode;
}> = ({ unreadCount = 0, healthState = "healthy", onViewHealth, children }) => (
  <Dropdown
    align="right"
    ariaLabel="Notifications"
    trigger={({ open, toggle }) => (
      <IconButton
        className="cw-header-icon-btn"
        label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
        aria-expanded={open}
        onClick={toggle}
      >
        <Bell size={16} />
        <span
          className={`cw-header-bell-dot is-${healthState === "healthy" ? "healthy" : healthState === "degraded" ? "degraded" : healthState === "down" ? "down" : "unknown"}`}
          aria-hidden="true"
        />
      </IconButton>
    )}
  >
    {(close) => (
      <div style={{ padding: "var(--space-3)", minWidth: "min(260px, calc(100vw - 32px))", display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", fontSize: "var(--text-sm)" }}>
            Platform Alerts
          </span>
          <HealthIndicator state={healthState} />
        </div>
        {children ?? (
          <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>
            {unreadCount > 0 ? `${unreadCount} alert(s) require attention.` : "All quiet — no active alerts."}
          </div>
        )}
        {onViewHealth && (
          <button
            type="button"
            className="cw-menu-item"
            onClick={() => {
              onViewHealth();
              close();
            }}
          >
            View System Health
          </button>
        )}
      </div>
    )}
  </Dropdown>
);

export interface AdminProfileMenuProps {
  name: string;
  email: string;
  role: string;
  themePreference: ThemePreference;
  onThemeChange: (next: ThemePreference) => void;
  onOpenAccount?: () => void;
  onSignOut: () => void;
}

export const AdminProfileMenu: React.FC<AdminProfileMenuProps> = ({
  name,
  email,
  role,
  themePreference,
  onThemeChange,
  onOpenAccount,
  onSignOut,
}) => (
  <Dropdown
    align="right"
    ariaLabel="Administrator menu"
    trigger={({ open, toggle }) => {
      const shortName = (name || email).split(/[\s@]/)[0];
      return (
        <button
          type="button"
          className="cw-profile-pill"
          aria-expanded={open}
          aria-label="Administrator menu"
          onClick={toggle}
        >
          <Avatar name={name || email} size="sm" />
          <span className="cw-profile-pill-name">{shortName}</span>
          <ChevronDown size={14} className="cw-profile-pill-chevron" aria-hidden="true" />
        </button>
      );
    }}
  >
    {(close) => (
      <div style={{ minWidth: "min(230px, calc(100vw - 32px))", padding: "var(--space-1)" }}>
        <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--divider)", marginBottom: "var(--space-1)" }}>
          <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)", fontSize: "var(--text-sm)" }}>
            {name || email}
          </div>
          <div style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)" }}>{role}</div>
        </div>
        <div style={{ padding: "4px 10px 6px", fontSize: "var(--text-xs)", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
          Appearance
        </div>
        <button
          type="button"
          className={`cw-menu-item${themePreference === "light" ? " is-active" : ""}`}
          onClick={() => onThemeChange("light")}
        >
          <Sun size={14} /> Light
        </button>
        <button
          type="button"
          className={`cw-menu-item${themePreference === "dark" ? " is-active" : ""}`}
          onClick={() => onThemeChange("dark")}
        >
          <Moon size={14} /> Dark
        </button>
        <button
          type="button"
          className={`cw-menu-item${themePreference === "system" ? " is-active" : ""}`}
          onClick={() => onThemeChange("system")}
        >
          <Monitor size={14} /> System
        </button>
        <div className="cw-menu-divider" />
        {onOpenAccount && (
          <button
            type="button"
            className="cw-menu-item"
            onClick={() => {
              onOpenAccount();
              close();
            }}
          >
            <Settings size={14} /> Account Settings
          </button>
        )}
        <button
          type="button"
          className="cw-menu-item is-danger"
          onClick={() => {
            onSignOut();
            close();
          }}
        >
          <LogOut size={14} /> Sign Out
        </button>
      </div>
    )}
  </Dropdown>
);

/* ── TopNavigation (Horizontal — No Permanent Sidebar) ──────────────────── */
export interface TopNavigationProps {
  brandLabel?: string;
  environment?: string;
  entries: TopNavEntry[];
  activePath: string;
  onNavigate: (to: string) => void;
  onOpenSearch?: () => void;
  onOpenMobileMenu?: () => void;
  notifications?: React.ReactNode;
  themeToggle?: React.ReactNode;
  profileMenu?: React.ReactNode;
}

export const TopNavigation: React.FC<TopNavigationProps> = ({
  brandLabel = "CoWatch",
  environment,
  entries,
  activePath,
  onNavigate,
  onOpenSearch,
  onOpenMobileMenu,
  notifications,
  themeToggle,
  profileMenu,
}) => (
  <header className="cw-topnav">
    <div className="cw-topnav-left">
      {onOpenMobileMenu && (
        <IconButton
          label="Open navigation menu"
          className="cw-mobile-menu-btn"
          onClick={onOpenMobileMenu}
        >
          <MenuIcon size={18} />
        </IconButton>
      )}
      <a
        href="/"
        className="cw-brand"
        aria-label={`${brandLabel} Admin Panel`}
        onClick={(e) => {
          e.preventDefault();
          onNavigate("/");
        }}
      >
        <img
          src="/brand/cowatch-admin-logo-light.webp"
          alt={`${brandLabel} Admin Panel`}
          className="cw-brand-logo cw-brand-logo-light"
          width={94}
          height={32}
        />
        <img
          src="/brand/cowatch-admin-logo-dark.webp"
          alt={`${brandLabel} Admin Panel`}
          className="cw-brand-logo cw-brand-logo-dark"
          width={94}
          height={32}
        />
      </a>
      {environment && <span className="cw-env-pill">{environment}</span>}
    </div>

    <nav className="cw-topnav-center" aria-label="Primary navigation">
      {entries.map((entry) => {
        if (entry.kind === "link") {
          return <NavigationItem key={entry.id} to={entry.to} label={entry.label} end={entry.end} icon={entry.icon} />;
        }
        const groupActive = entry.items.some((item) =>
          item.to === "/" ? activePath === "/" : activePath.startsWith(item.to),
        );
        return (
          <NavigationDropdown
            key={entry.id}
            label={entry.label}
            icon={entry.icon}
            active={groupActive}
            items={entry.items}
            onNavigate={onNavigate}
          />
        );
      })}
    </nav>

    <div className="cw-topnav-right">
      {onOpenSearch && <GlobalSearch onOpen={onOpenSearch} />}
      {notifications}
      {themeToggle}
      {profileMenu}
    </div>
  </header>
);

/* ── Breadcrumbs, PageContainer, PageHeader ──────────────────────────────── */
export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export const Breadcrumbs: React.FC<{
  items: BreadcrumbItem[];
  onNavigate?: (to: string) => void;
}> = ({ items, onNavigate }) => {
  if (items.length === 0) return null;
  return (
    <nav className="cw-breadcrumbs" aria-label="Breadcrumb">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <React.Fragment key={`${item.label}-${idx}`}>
            {idx > 0 && <ChevronRight size={13} aria-hidden="true" />}
            {isLast || !item.to ? (
              <span className="cw-breadcrumb-current" aria-current={isLast ? "page" : undefined}>
                {item.label}
              </span>
            ) : (
              <a
                href={item.to}
                className="cw-breadcrumb-link"
                onClick={(e) => {
                  if (onNavigate) {
                    e.preventDefault();
                    onNavigate(item.to!);
                  }
                }}
              >
                {item.label}
              </a>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
};

export const PageContainer: React.FC<{
  narrow?: boolean;
  transitionKey?: string;
  children: React.ReactNode;
}> = ({ narrow = false, transitionKey, children }) => {
  const ref = useRef<HTMLElement>(null);
  useEnterAnimation(ref, { y: 8, duration: 0.22, key: transitionKey });
  return (
    <main ref={ref} className={`cw-main${narrow ? " cw-main-narrow" : ""}`}>
      {children}
    </main>
  );
};

/* ── CommandPalette (Ctrl/Cmd+K, Arrow Up/Down/Enter/Esc) ───────────────── */
export interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  onSelect: () => void;
}

export const CommandPalette: React.FC<{
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
  placeholder?: string;
}> = ({ open, onClose, items, placeholder = "Jump to a section..." }) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.label.toLowerCase().includes(q) || (i.hint ?? "").toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0);
  }, [filtered.length, activeIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) {
        target.onSelect();
        onClose();
      }
    }
  };

  return (
    <Modal open={open} title="Quick Navigation" onClose={onClose} maxWidth={480}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }} onKeyDown={handleKeyDown}>
        <SearchInput
          inputRef={inputRef}
          value={query}
          onChange={(v) => {
            setQuery(v);
            setActiveIndex(0);
          }}
          placeholder={placeholder}
          ariaLabel="Quick navigation search"
        />
        {filtered.length === 0 ? (
          <EmptyState title="No matching destinations" />
        ) : (
          <div className="cw-cmd-list" role="listbox" aria-label="Destinations">
            {filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`cw-cmd-item${idx === activeIndex ? " is-selected" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  item.onSelect();
                  onClose();
                }}
              >
                <span>{item.label}</span>
                {item.hint && <KeyboardShortcutHint keys={item.hint} />}
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
};

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  breadcrumbs?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ title, subtitle, breadcrumbs, actions }) => (
  <header>
    {breadcrumbs}
    <div className="cw-page-header">
      <div>
        <h1 className="cw-page-title">{title}</h1>
        {subtitle && <p className="cw-page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="cw-page-actions">{actions}</div>}
    </div>
  </header>
);
