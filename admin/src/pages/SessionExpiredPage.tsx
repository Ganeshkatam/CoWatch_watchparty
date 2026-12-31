import React, { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Clock, Lock, LogIn, Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";

export const SessionExpiredPage: React.FC<{ returnTo?: string }> = ({ returnTo }) => {
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const contentRef = useRef<HTMLElement>(null);

  useStaggerChildren(contentRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  const loginPath = returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login";

  return (
    <div className="cw-forgot-shell">
      <header className="cw-forgot-topbar">
        <a
          href="/login"
          className="cw-brand"
          aria-label="CoWatch Admin Panel"
          onClick={(e) => {
            e.preventDefault();
            navigate(loginPath);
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

      <main className="cw-forgot-grid">
        <section className="cw-login-hero" aria-hidden="true">
          <div className="cw-login-illustration-wrap" style={{ marginTop: 0, maxWidth: 400 }}>
            <img
              src="/brand/session-expired-light.webp"
              alt=""
              className="cw-login-illustration cw-login-illustration-light"
              width={400}
              height={320}
            />
            <img
              src="/brand/session-expired-dark.webp"
              alt=""
              className="cw-login-illustration cw-login-illustration-dark"
              width={400}
              height={320}
            />
          </div>
        </section>

        <section ref={contentRef} className="cw-mfa-content" aria-label="Session Expired">
          <h1 className="cw-verify-title">Session Expired</h1>
          <p className="cw-verify-subtitle">Your session has ended for security reasons.</p>

          <ul className="cw-expired-list">
            <li>
              <span className="cw-expired-icon" aria-hidden="true"><Lock size={15} /></span>
              <span>You&apos;ve been signed out automatically.</span>
            </li>
            <li>
              <span className="cw-expired-icon" aria-hidden="true"><ShieldCheck size={15} /></span>
              <span>This helps keep your account secure.</span>
            </li>
            <li>
              <span className="cw-expired-icon" aria-hidden="true"><Clock size={15} /></span>
              <span>Please sign in again to continue.</span>
            </li>
          </ul>

          <Button
            variant="primary"
            size="lg"
            leftIcon={<LogIn size={17} />}
            className="cw-login-submit"
            onClick={() => navigate(loginPath)}
          >
            Sign In Again
          </Button>
        </section>
      </main>
    </div>
  );
};
