import React, { useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import {
  PageContainer,
  TopNavigation,
  type TopNavEntry,
} from "../components/navigation";
import { Drawer } from "../components/feedback";
import { useStaggerChildren } from "../theme/motion";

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
 * Automatically adapts to a compact bottom-sheet menu on mobile (<768px).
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
  const mobileNavRef = useRef<HTMLDivElement>(null);

  useStaggerChildren(mobileNavRef, ".cw-mobile-nav-tile, .cw-mobile-nav-section", {
    y: 6,
    duration: 0.18,
    stagger: 0.025,
    key: mobileOpen ? "open" : "closed",
  });

  const handleNavigate = (to: string) => {
    setMobileOpen(false);
    onNavigate(to);
  };

  const primaryLinks = navEntries.filter((e): e is Extract<TopNavEntry, { kind: "link" }> => e.kind === "link");
  const groups = navEntries.filter((e): e is Extract<TopNavEntry, { kind: "group" }> => e.kind === "group");
  const hasOddPrimary = primaryLinks.length % 2 === 1;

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
        title="Menu"
        onClose={() => setMobileOpen(false)}
      >
        <div ref={mobileNavRef} className="cw-mobile-nav">
          {primaryLinks.length > 0 && (
            <div className="cw-mobile-nav-grid" role="navigation" aria-label="Main sections">
              {primaryLinks.map((entry, idx) => {
                const spanFull = hasOddPrimary && idx === 0;
                return (
                  <NavLink
                    key={entry.id}
                    to={entry.to}
                    end={entry.end}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `cw-mobile-nav-tile${spanFull ? " is-primary-span" : ""}${isActive ? " is-active" : ""}`
                    }
                  >
                    {entry.icon && (
                      <span className="cw-mobile-nav-icon" aria-hidden="true">
                        {entry.icon}
                      </span>
                    )}
                    <span className="cw-mobile-nav-tile-label">{entry.label}</span>
                    {spanFull && <ChevronRight size={15} className="cw-mobile-nav-chevron" aria-hidden="true" />}
                  </NavLink>
                );
              })}
            </div>
          )}

          {groups.map((group) => (
            <div key={group.id} className="cw-mobile-nav-section">
              <div className="cw-mobile-nav-section-label">{group.label}</div>
              <div className="cw-mobile-nav-list" role="navigation" aria-label={group.label}>
                {group.items.map((item) => (
                  <NavLink
                    key={item.id}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) => `cw-mobile-nav-row${isActive ? " is-active" : ""}`}
                  >
                    {item.icon && (
                      <span className="cw-mobile-nav-icon" aria-hidden="true">
                        {item.icon}
                      </span>
                    )}
                    <span className="cw-mobile-nav-tile-label">{item.label}</span>
                    <ChevronRight size={15} className="cw-mobile-nav-chevron" aria-hidden="true" />
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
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
