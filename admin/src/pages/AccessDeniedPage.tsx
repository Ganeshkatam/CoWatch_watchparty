import React, { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Home, LogOut, Monitor, Moon, ShieldAlert, Sun } from "lucide-react";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";

export const AccessDeniedPage: React.FC<{
  message?: string | null;
  onSignOut?: () => void;
  showDashboard?: boolean;
}> = ({ message, onSignOut, showDashboard = true }) => {
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const contentRef = useRef<HTMLElement>(null);

  useStaggerChildren(contentRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  return (
    <div className="cw-forgot-shell">
      <header className="cw-forgot-topbar">
        <a
          href="/"
          className="cw-brand"
          aria-label="CoWatch Admin Panel"
          onClick={(e) => {
            e.preventDefault();
            navigate(showDashboard ? "/" : "/login");
          }}
        >
          <img
            src="/brand/cowatch-admin-logo-light.webp"
            alt="CoWatch Admin Panel"
            className="cw-brand-logo cw-brand-logo-light"
            width={94}
            height={32}
          />
          <img
            src="/brand/cowatch-admin-logo-dark.webp"
            alt="CoWatch Admin Panel"
            className="cw-brand-logo cw-brand-logo-dark"
            width={94}
            height={32}
          />
        </a>

        <div className="cw-forgot-topbar-right">
          <SegmentedControl<ThemePreference>
            ariaLabel="Theme preference"
            value={preference}
            onChange={setPreference}
            options={[
              { value: "light", label: "Light", icon: <Sun size={13} /> },
              { value: "dark", label: "Dark", icon: <Moon size={13} /> },
              { value: "system", label: "System", icon: <Monitor size={13} /> },
            ]}
          />
          <span className="cw-brand-pill">Admin Panel</span>
        </div>
      </header>

      <main className="cw-state-center">
        <section ref={contentRef} className="cw-state-stack" aria-label="Access Denied">
          <div className="cw-state-illustration" aria-hidden="true">
            <svg width="280" height="200" viewBox="0 0 280 200" fill="none" style={{ width: "100%", height: "auto" }}>
              <ellipse cx="140" cy="118" rx="112" ry="64" fill="var(--brand-primary-soft)" opacity="0.7" />
              <rect x="64" y="34" width="144" height="120" rx="10" fill="var(--bg-card)" stroke="var(--text-heading)" strokeWidth="4" />
              <rect x="64" y="34" width="144" height="22" rx="6" fill="var(--text-heading)" />
              <circle cx="79" cy="45" r="3.5" fill="var(--status-danger-fg)" />
              <circle cx="91" cy="45" r="3.5" fill="var(--status-warning-fg)" />
              <circle cx="103" cy="45" r="3.5" fill="var(--status-success-fg)" />
              <circle cx="136" cy="102" r="24" fill="var(--brand-primary-soft)" />
              <rect x="122" y="99" width="28" height="21" rx="5" fill="var(--brand-primary)" />
              <path d="M128 99V92C128 87.6 131.6 84 136 84C140.4 84 144 87.6 144 92V99" stroke="var(--brand-primary)" strokeWidth="4.5" strokeLinecap="round" />
              <circle cx="136" cy="108" r="2.6" fill="var(--brand-on-primary)" />
              <rect x="134.8" y="109" width="2.4" height="5" rx="1" fill="var(--brand-on-primary)" />
              <rect x="172" y="118" width="76" height="18" rx="4" fill="var(--brand-primary)" />
              <path d="M182 118L192 136M204 118L214 136M226 118L236 136" stroke="var(--brand-on-primary)" strokeWidth="6" />
              <path d="M184 136L178 164M236 136L242 164" stroke="var(--text-heading)" strokeWidth="4.5" strokeLinecap="round" />
              <path d="M222 28L226 20M230 36L238 34M229 44L235 49" stroke="var(--brand-primary)" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </div>

          <h1 className="cw-state-title">Access Denied</h1>
          <p className="cw-state-subtitle">
            You don&apos;t have permission to access this page.
          </p>

          <div className="cw-state-callout">
            <span className="cw-state-callout-icon" aria-hidden="true">
              <ShieldAlert size={20} />
            </span>
            <div className="cw-state-callout-divider" aria-hidden="true" />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--text-heading)" }}>
                Insufficient Permissions
              </div>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)", marginTop: 2 }}>
                {message || "Contact the owner if you think this is a mistake."}
              </div>
            </div>
          </div>

          <div className="cw-state-actions">
            {onSignOut ? (
              <Button size="lg" leftIcon={<LogOut size={16} />} onClick={onSignOut}>
                Sign Out
              </Button>
            ) : (
              <Button size="lg" leftIcon={<ArrowLeft size={16} />} onClick={() => navigate(-1)}>
                Go Back
              </Button>
            )}
            {showDashboard && (
              <Button variant="primary" size="lg" leftIcon={<Home size={16} />} onClick={() => navigate("/")}>
                Go to Dashboard
              </Button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
