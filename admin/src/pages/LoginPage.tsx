import React, { useEffect, useRef, useState } from "react";
import { Lock, LogIn, Mail, Moon, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, IconButton } from "../components/ui/index";
import { Checkbox, FormError, FormField, PasswordInput, TextInput } from "../components/forms";
import { Alert, Modal } from "../components/feedback";

const REMEMBER_EMAIL_KEY = "cowatch-admin-remember-email";

export const LoginPage: React.FC = () => {
  const { signIn, requestPasswordReset, configured, authError } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const heroRef = useRef<HTMLElement>(null);
  const formWrapRef = useRef<HTMLElement>(null);

  const [email, setEmail] = useState("");
  const [rememberEmail, setRememberEmail] = useState(false);
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  useStaggerChildren(heroRef, ":scope > *", { y: 12, duration: 0.34, stagger: 0.055 });
  useStaggerChildren(formWrapRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(REMEMBER_EMAIL_KEY);
      if (saved) {
        setEmail(saved);
        setRememberEmail(true);
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    const nextErrors: { email?: string; password?: string } = {};
    if (!trimmedEmail) nextErrors.email = "Email address is required.";
    if (!password) nextErrors.password = "Password is required.";
    setFieldErrors(nextErrors);
    if (nextErrors.email || nextErrors.password) return;

    try {
      if (rememberEmail) {
        window.localStorage.setItem(REMEMBER_EMAIL_KEY, trimmedEmail);
      } else {
        window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
      }
    } catch {
      // Ignore storage access errors.
    }

    setSubmitting(true);
    const err = await signIn(trimmedEmail, password);
    setSubmitting(false);
    if (err) setError(err);
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetSent(false);
    const trimmed = resetEmail.trim();
    if (!trimmed) {
      setResetError("Enter your administrator email address.");
      return;
    }
    setResetSubmitting(true);
    const err = await requestPasswordReset(trimmed);
    setResetSubmitting(false);
    if (err) {
      setResetError(err);
    } else {
      setResetSent(true);
    }
  };

  return (
    <div className="cw-login-shell">
      {/* Subtle decorative waves inheriting --brand-primary */}
      <svg className="cw-login-wave-top" viewBox="0 0 420 220" fill="none" aria-hidden="true">
        <path d="M120 0C190 90 290 115 420 205V0H120Z" fill="currentColor" fillOpacity="0.45" />
        <path d="M210 0C270 72 340 102 420 150V0H210Z" fill="currentColor" fillOpacity="0.6" />
      </svg>
      <svg className="cw-login-wave-bottom" viewBox="0 0 380 180" fill="none" aria-hidden="true">
        <path d="M0 40C105 95 215 128 340 180H0V40Z" fill="currentColor" fillOpacity="0.55" />
        <path d="M0 95C85 130 165 154 245 180H0V95Z" fill="currentColor" fillOpacity="0.7" />
      </svg>

      <div className="cw-auth-theme-toggle" style={{ zIndex: 2 }}>
        <IconButton
          label={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={toggleTheme}
        >
          {resolvedTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </IconButton>
      </div>

      {/* Left Branding Hero */}
      <section ref={heroRef} className="cw-login-hero" aria-label="CoWatch Platform Administration">
        <div>
          <img
            src="/brand/cowatch-admin-logo-light.webp"
            alt="CoWatch Admin Panel"
            className="cw-brand-logo cw-brand-logo-lg cw-brand-logo-light"
            width={129}
            height={44}
          />
          <img
            src="/brand/cowatch-admin-logo-dark.webp"
            alt="CoWatch Admin Panel"
            className="cw-brand-logo cw-brand-logo-lg cw-brand-logo-dark"
            width={129}
            height={44}
          />
        </div>

        <h1 className="cw-login-headline">
          Platform
          <span className="cw-login-headline-accent">Administration</span>
        </h1>

        <p className="cw-login-subtitle">
          Manage users, rooms, moderation, analytics and platform operations.
        </p>

        <div className="cw-login-illustration-wrap">
          <img
            src="/brand/login-illustration.webp"
            alt=""
            aria-hidden="true"
            className="cw-login-illustration"
            width={360}
            height={217}
          />
        </div>
      </section>

      <div className="cw-login-divider" aria-hidden="true" />

      {/* Right Sign In Form */}
      <section ref={formWrapRef} className="cw-login-form-wrap" aria-label="Sign In">
        <h2 className="cw-login-form-title">Sign In</h2>
        <p className="cw-login-form-sub">Access the CoWatch administration panel</p>

        {!configured && (
          <div style={{ marginBottom: "var(--space-4)" }}>
            <Alert tone="warning" title="Authentication not configured">
              Missing <span className="cw-mono">VITE_SUPABASE_URL</span> or{" "}
              <span className="cw-mono">VITE_SUPABASE_PUBLISHABLE_KEY</span> in{" "}
              <span className="cw-mono">admin/.env</span>.
            </Alert>
          </div>
        )}

        {(error || authError) && (
          <div style={{ marginBottom: "var(--space-4)" }}>
            <FormError message={error || authError} />
          </div>
        )}

        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}
          noValidate
        >
          <FormField label="Email address" htmlFor="admin-email" error={fieldErrors.email}>
            <TextInput
              id="admin-email"
              type="email"
              autoComplete="email"
              leadingIcon={<Mail size={15} />}
              invalid={Boolean(fieldErrors.email)}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter your admin email"
              disabled={!configured || submitting}
              style={{ height: 42 }}
            />
          </FormField>

          <FormField label="Password" htmlFor="admin-password" error={fieldErrors.password}>
            <PasswordInput
              id="admin-password"
              autoComplete="current-password"
              leadingIcon={<Lock size={15} />}
              invalid={Boolean(fieldErrors.password)}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              disabled={!configured || submitting}
              style={{ height: 42 }}
            />
          </FormField>

          <div className="cw-login-meta-row">
            <Checkbox
              label="Remember me"
              checked={rememberEmail}
              onChange={(e) => setRememberEmail(e.target.checked)}
              disabled={!configured || submitting}
            />
            <button
              type="button"
              className="cw-link-btn"
              onClick={() => {
                setResetEmail(email.trim());
                setResetError(null);
                setResetSent(false);
                setResetOpen(true);
              }}
            >
              Forgot password?
            </button>
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={submitting}
            disabled={!configured}
            leftIcon={<LogIn size={16} />}
            className="cw-login-submit"
          >
            {submitting ? "Verifying..." : "Sign In"}
          </Button>
        </form>
      </section>

      <Modal
        open={resetOpen}
        title="Reset Administrator Password"
        onClose={() => setResetOpen(false)}
        maxWidth={420}
      >
        {resetSent ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <Alert tone="success" title="Reset link requested">
              If an administrator account exists for <span className="cw-mono">{resetEmail.trim()}</span>, a
              password reset link has been sent.
            </Alert>
            <Button variant="primary" onClick={() => setResetOpen(false)}>
              Back to Sign In
            </Button>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleResetSubmit(e)}
            style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}
            noValidate
          >
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: "var(--text-base)" }}>
              Enter your administrator email address to receive a password reset link.
            </p>
            <FormError message={resetError} />
            <FormField label="Email address" htmlFor="reset-admin-email" required>
              <TextInput
                id="reset-admin-email"
                type="email"
                autoComplete="email"
                leadingIcon={<Mail size={15} />}
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="Enter your admin email"
                disabled={!configured || resetSubmitting}
              />
            </FormField>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
              <Button onClick={() => setResetOpen(false)} disabled={resetSubmitting}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={resetSubmitting} disabled={!configured}>
                Send Reset Link
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
