import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Mail, Monitor, Moon, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";
import { FormError, FormField, TextInput } from "../components/forms";
import { Alert } from "../components/feedback";

export const ForgotPasswordPage: React.FC = () => {
  const { requestPasswordReset, configured } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const heroRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLElement>(null);

  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  useStaggerChildren(heroRef, ":scope > *", { y: 12, duration: 0.34, stagger: 0.055 });
  useStaggerChildren(cardRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = email.trim();
    if (!trimmed) {
      setFieldError("Email address is required.");
      return;
    }
    setFieldError(null);
    setSubmitting(true);
    const err = await requestPasswordReset(trimmed);
    setSubmitting(false);
    if (err) {
      setError(err);
    } else {
      setSent(true);
    }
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
          <Button variant="ghost" size="sm" leftIcon={<ArrowLeft size={15} />} onClick={() => navigate("/login")}>
            Back to Sign In
          </Button>
        </div>
      </header>

      <main className="cw-forgot-grid">
        {/* Left Hero */}
        <section ref={heroRef} className="cw-login-hero" aria-label="Forgot Password">
          <h1 className="cw-login-headline" style={{ marginTop: 0 }}>
            Forgot Your
            <br />
            Password?
          </h1>
          <p className="cw-login-subtitle">
            No worries. Enter your admin email and we&apos;ll send you a reset link.
          </p>
          <div className="cw-login-illustration-wrap">
            <img
              src="/brand/forgot-illustration-light.webp"
              alt=""
              aria-hidden="true"
              className="cw-login-illustration cw-login-illustration-light"
              width={360}
              height={272}
            />
            <img
              src="/brand/forgot-illustration-dark.webp"
              alt=""
              aria-hidden="true"
              className="cw-login-illustration cw-login-illustration-dark"
              width={360}
              height={272}
            />
          </div>
        </section>

        {/* Right Elevated Card */}
        <section ref={cardRef} className="cw-forgot-card" aria-label="Reset Password">
          <div className="cw-forgot-icon-badge" aria-hidden="true">
            <Mail size={22} />
          </div>

          <h2 className="cw-forgot-card-title">Reset Password</h2>
          <p className="cw-forgot-card-sub">
            Enter your admin email to receive a password reset link.
          </p>

          {!configured && (
            <div style={{ marginBottom: "var(--space-4)" }}>
              <Alert tone="warning" title="Authentication not configured">
                Missing <span className="cw-mono">VITE_SUPABASE_URL</span> or{" "}
                <span className="cw-mono">VITE_SUPABASE_PUBLISHABLE_KEY</span> in{" "}
                <span className="cw-mono">admin/.env</span>.
              </Alert>
            </div>
          )}

          {sent ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              <Alert tone="success" title="Reset link requested">
                If an administrator account exists for <span className="cw-mono">{email.trim()}</span>, a
                password reset link has been sent.
              </Alert>
              <Button
                variant="primary"
                size="lg"
                leftIcon={<ArrowLeft size={16} />}
                className="cw-login-submit"
                onClick={() => navigate("/login")}
              >
                Back to Sign In
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-5)" }}
              noValidate
            >
              <FormError message={error} />
              <FormField label="Email address" htmlFor="forgot-admin-email" error={fieldError}>
                <TextInput
                  id="forgot-admin-email"
                  type="email"
                  autoComplete="email"
                  leadingIcon={<Mail size={15} />}
                  invalid={Boolean(fieldError)}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your admin email"
                  disabled={!configured || submitting}
                  style={{ height: 42 }}
                />
              </FormField>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                disabled={!configured}
                rightIcon={<ArrowRight size={16} />}
                className="cw-login-submit"
              >
                {submitting ? "Sending..." : "Send Reset Link"}
              </Button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
};
