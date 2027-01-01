import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Lock, LogIn, Mail, Monitor, Moon, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { sanitizeAdminReturnTo } from "../lib/auth";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, CustomDropdown } from "../components/ui/index";
import { FormError, FormField, PasswordInput, TextInput } from "../components/forms";
import { Alert, useToast } from "../components/feedback";

const LEGACY_REMEMBER_EMAIL_KEY = "cowatch-admin-remember-email";

export const LoginPage: React.FC = () => {
  const { signIn, configured, authError } = useAuth();
  const { preference, setPreference } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const heroRef = useRef<HTMLElement>(null);
  const formWrapRef = useRef<HTMLElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useStaggerChildren(heroRef, ":scope > *", { y: 12, duration: 0.34, stagger: 0.055 });
  useStaggerChildren(formWrapRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  useEffect(() => {
    try {
      window.localStorage.removeItem(LEGACY_REMEMBER_EMAIL_KEY);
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

    setSubmitting(true);
    const result = await signIn(trimmedEmail, password);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.mfaPending) {
      navigate(result.mfaEnrolled ? "/verify-2fa" : "/setup-2fa");
      return;
    }
    toast.success("Signed in to CoWatch Admin.");
    const returnTo = sanitizeAdminReturnTo(new URLSearchParams(location.search).get("next"));
    navigate(returnTo || "/", { replace: true });
  };

  return (
    <div className="cw-login-shell">
      <div className="cw-auth-theme-toggle" style={{ zIndex: 2 }}>
        <CustomDropdown
          ariaLabel="Theme preference"
          size="sm"
          fullWidth={false}
          minMenuWidth={138}
          value={preference}
          onChange={(val) => setPreference(val as ThemePreference)}
          options={[
            { value: "light", label: "Light", icon: <Sun size={14} /> },
            { value: "dark", label: "Dark", icon: <Moon size={14} /> },
            { value: "system", label: "System", icon: <Monitor size={14} /> },
          ]}
        />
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
          <br />
          Administration
        </h1>

        <p className="cw-login-subtitle">
          Manage users, rooms, moderation, analytics and platform operations.
        </p>

        <div className="cw-login-illustration-wrap">
          <img
            src="/brand/login-illustration-light.webp"
            alt=""
            aria-hidden="true"
            className="cw-login-illustration cw-login-illustration-light"
            width={360}
            height={272}
          />
          <img
            src="/brand/login-illustration-dark.webp"
            alt=""
            aria-hidden="true"
            className="cw-login-illustration cw-login-illustration-dark"
            width={360}
            height={272}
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
            <Alert tone="warning" title="Sign-in unavailable">
              Sign-in is temporarily unavailable. Please try again later.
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
          autoComplete="off"
          noValidate
        >
          <FormField label="Email address" htmlFor="admin-email" error={fieldErrors.email}>
            <TextInput
              id="admin-email"
              name="admin-email"
              type="email"
              autoComplete="off"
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
              name="admin-password"
              autoComplete="new-password"
              leadingIcon={<Lock size={15} />}
              invalid={Boolean(fieldErrors.password)}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              disabled={!configured || submitting}
              style={{ height: 42 }}
            />
          </FormField>

          <div className="cw-login-meta-row" style={{ justifyContent: "flex-end" }}>
            <button
              type="button"
              className="cw-link-btn"
              onClick={() => navigate("/forgot-password")}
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
    </div>
  );
};
