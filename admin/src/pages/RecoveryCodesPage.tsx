import React, { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Check, Download, Info, KeyRound, Monitor, Moon, ShieldCheck, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, CopyButton, SegmentedControl } from "../components/ui/index";
import { Checkbox } from "../components/forms";
import { Alert } from "../components/feedback";

export const RecoveryCodesPage: React.FC = () => {
  const { recoveryCodes } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const contentRef = useRef<HTMLElement>(null);

  const stateCodes = (location.state as { codes?: string[] } | null)?.codes;
  const codes =
    Array.isArray(stateCodes) && stateCodes.length > 0
      ? stateCodes
      : recoveryCodes.length > 0
        ? recoveryCodes
        : null;
  const [savedConfirmed, setSavedConfirmed] = useState(false);

  useStaggerChildren(contentRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  const handleDownload = () => {
    if (!codes) return;
    const blob = new Blob([`CoWatch Admin Recovery Codes\n\n${codes.join("\n")}\n`], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cowatch-admin-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="cw-forgot-shell">
      <header className="cw-forgot-topbar">
        <a
          href="/"
          className="cw-brand"
          aria-label="CoWatch Admin Panel"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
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
          <span className="cw-otp-topbar-badge">
            <ShieldCheck size={16} aria-hidden="true" />
            Two-Factor Authentication
          </span>
        </div>
      </header>

      <main className="cw-forgot-grid">
        {/* Left: Real codes sheet (or honest unavailable notice — zero fake codes!) */}
        <section className="cw-recovery-sheet-wrap" aria-label="Recovery codes list">
          <div className="cw-recovery-sheet">
            <div className="cw-recovery-key-badge" aria-hidden="true">
              <KeyRound size={22} />
            </div>

            {codes ? (
              <>
                <div className="cw-recovery-code-list">
                  {codes.map((c) => (
                    <div key={c} className="cw-recovery-code cw-mono">
                      <span>{c}</span>
                      <CopyButton value={c} label={`Copy ${c}`} />
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="cw-recovery-download-fab"
                  aria-label="Download recovery codes"
                  title="Download recovery codes"
                  onClick={handleDownload}
                >
                  <Download size={20} />
                </button>
              </>
            ) : (
              <div style={{ padding: "var(--space-2) 0" }}>
                <Alert tone="info" title="No newly issued recovery codes">
                  Recovery codes are shown once when you enroll an authenticator app or regenerate them.
                  Store them safely — each code is hashed in PostgreSQL and can be used only once.
                </Alert>
              </div>
            )}
          </div>
        </section>

        {/* Right: Guidance & Gate */}
        <section ref={contentRef} className="cw-mfa-content" aria-label="Save Your Recovery Codes">
          <h1 className="cw-verify-title">Save Your Recovery Codes</h1>
          <p className="cw-verify-subtitle">
            These codes can be used to access your account if you lose your authenticator device.
          </p>

          <div className="cw-recovery-important">
            <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <div>
              <div style={{ fontWeight: "var(--weight-semibold)", color: "var(--brand-text-on-soft)" }}>
                Important
              </div>
              <div style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)", marginTop: 2 }}>
                Save these codes in a safe place. Each code can be used only once.
              </div>
            </div>
          </div>

          <Checkbox
            label="I've saved my recovery codes securely."
            checked={savedConfirmed}
            onChange={(e) => setSavedConfirmed(e.target.checked)}
          />

          <Button
            variant="primary"
            size="lg"
            disabled={codes !== null && !savedConfirmed}
            leftIcon={<Check size={17} />}
            className="cw-login-submit"
            onClick={() => navigate("/")}
          >
            Continue to Admin Panel
          </Button>
        </section>
      </main>
    </div>
  );
};
