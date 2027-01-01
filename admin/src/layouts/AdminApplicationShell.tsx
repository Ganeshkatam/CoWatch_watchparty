import React, { useState } from "react";
import {
  NavigationItem,
  PageContainer,
  TopNavigation,
  type TopNavEntry,
} from "../components/navigation";
import { Drawer } from "../components/feedback";

export interface AdminApplicationShellProps {
  brandLabel?: string;
  environment?: string;
  navEntries: TopNavEntry[];
  activePath: string;
  onNavigate: (to: string) => void;
  onOpenSearch?: () => void;
  notifications?: React.ReactNode;
  themeToggle?: React.ReactNode;
  profileMenu?: React.ReactNode;
  narrow?: boolean;
  children: React.ReactNode;
}

/**
 * Horizontal top-navigation shell for CoWatch Admin (no permanent sidebar).
 * Automatically adapts to a compact slide-over sheet on mobile (<768px).
 */
export const AdminApplicationShell: React.FC<AdminApplicationShellProps> = ({
  brandLabel = "CoWatch",
  environment,
  navEntries,
  activePath,
  onNavigate,
  onOpenSearch,
  notifications,
  themeToggle,
  profileMenu,
  narrow = false,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNavigate = (to: string) => {
    setMobileOpen(false);
    onNavigate(to);
  };

  return (
    <div className="cw-shell">
      <TopNavigation
        brandLabel={brandLabel}
        environment={environment}
        entries={navEntries}
        activePath={activePath}
        onNavigate={handleNavigate}
        onOpenSearch={onOpenSearch}
        onOpenMobileMenu={() => setMobileOpen(true)}
        notifications={notifications}
        themeToggle={themeToggle}
        profileMenu={profileMenu}
      />

      <Drawer
        open={mobileOpen}
        title="Navigation"
        onClose={() => setMobileOpen(false)}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
          {navEntries.map((entry) => {
            if (entry.kind === "link") {
              return (
                <NavigationItem
                  key={entry.id}
                  to={entry.to}
                  label={entry.label}
                  end={entry.end}
                  onClick={() => setMobileOpen(false)}
                />
              );
            }
            return (
              <div key={entry.id} style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: "var(--space-2)" }}>
                <div
                  style={{
                    fontSize: "var(--text-xs)",
                    fontWeight: "var(--weight-semibold)",
                    color: "var(--text-muted)",
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    padding: "4px 12px",
                  }}
                >
                  {entry.label}
                </div>
                {entry.items.map((item) => (
                  <NavigationItem
                    key={item.id}
                    to={item.to}
                    label={item.label}
                    end={item.end}
                    onClick={() => setMobileOpen(false)}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </Drawer>

      <PageContainer
        narrow={narrow}
        transitionKey={`/${activePath.split("/").filter(Boolean)[0] ?? ""}`}
      >
        {children}
      </PageContainer>
    </div>
  );
};
