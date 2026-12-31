import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { HelpCircle, Mail, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";
import { Alert, Modal } from "../components/feedback";

const RESEND_COOLDOWN_SEC = 60;

export const VerifyEmailPage: React.FC = () => {
  const { principal, resendVerification, signOut, configured } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const contentRef = useRef<HTMLElement>(null);

  const email = (searchParams.get("email") || principal?.email || "").trim();
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  useStaggerChildren(contentRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const handleResend = async () => {
    if (!email || cooldown > 0) return;
    setError(null);
    setStatusMessage(null);
    setResending(true);
    const err = await resendVerification(email);
    setResending(false);
    if (err) {
      setError(err);
    } else {
      setStatusMessage("A new verification email has been requested.");
      setCooldown(RESEND_COOLDOWN_SEC);
    }
  };

  const handleChangeEmail = async () => {
    await signOut();
    navigate("/login");
  };

  return (
    <div className="cw-forgot-shell">
      <header className="cw-forgot-topbar">
        <a
          href="/login"
          className="cw-brand"
          aria-label="CoWatch Admin Panel"
          onClick={(e) => {
            e.preventDefault();
            navigate("/login");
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
          <Button variant="ghost" size="sm" leftIcon={<HelpCircle size={15} />} onClick={() => setHelpOpen(true)}>
            Need Help?
          </Button>
        </div>
      </header>

      <main className="cw-forgot-grid">
        <section className="cw-login-hero" aria-hidden="true">
          <div className="cw-login-illustration-wrap" style={{ marginTop: 0, maxWidth: 400 }}>
            <img
              src="/brand/verify-illustration-light.webp"
              alt=""
              className="cw-login-illustration cw-login-illustration-light"
              width={400}
              height={320}
            />
            <img
              src="/brand/verify-illustration-dark.webp"
              alt=""
              className="cw-login-illustration cw-login-illustration-dark"
              width={400}
              height={320}
            />
          </div>
        </section>

        <section ref={contentRef} className="cw-verify-content" aria-label="Verify Your Email">
          <h1 className="cw-verify-title">Verify Your Email</h1>
          <p className="cw-verify-subtitle">We&apos;ve sent a verification link to</p>

          {email ? (
            <div className="cw-verify-email-pill">
              <Mail size={16} aria-hidden="true" />
              <span className="cw-mono">{email}</span>
            </div>
          ) : (
            <Alert tone="info">Sign in with your administrator email to request a verification link.</Alert>
          )}

          <p className="cw-verify-help">
            Check your inbox and click the link to verify your account.
          </p>

          {!configured && (
            <Alert tone="warning" title="Authentication not configured">
              Missing <span className="cw-mono">VITE_API_URL</span> in <span className="cw-mono">admin/.env</span>.
            </Alert>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          {statusMessage && <Alert tone="success">{statusMessage}</Alert>}

          <div className="cw-verify-actions">
            <Button
              size="lg"
              loading={resending}
              disabled={!configured || !email || cooldown > 0}
              leftIcon={<RefreshCw size={15} />}
              onClick={() => void handleResend()}
            >
              {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend Verification Link"}
            </Button>

            <button type="button" className="cw-link-btn" onClick={() => void handleChangeEmail()}>
              Change Email
            </button>
          </div>
        </section>
      </main>

      <Modal
        open={helpOpen}
        title="Email Verification Help"
        onClose={() => setHelpOpen(false)}
        maxWidth={420}
        footer={
          <Button variant="primary" onClick={() => setHelpOpen(false)}>
            Got it
          </Button>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", color: "var(--text-secondary)" }}>
          <p style={{ margin: 0 }}>If you do not see the verification email within a few minutes:</p>
          <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
            <li>Check your spam, junk, or promotions folder.</li>
            <li>Confirm your email address matches an invited CoWatch administrator account.</li>
            <li>Wait 60 seconds and click <strong style={{ color: "var(--text-heading)" }}>Resend Verification Link</strong>.</li>
            <li>If delivery still fails, contact the Platform Owner to inspect email outbox logs.</li>
          </ul>
        </div>
      </Modal>
    </div>
  );
};
