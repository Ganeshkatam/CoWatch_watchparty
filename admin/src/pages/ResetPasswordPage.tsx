import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, CheckCircle2, Circle, Lock, Monitor, Moon, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";
import { FormError, FormField, PasswordInput } from "../components/forms";
import { Alert } from "../components/feedback";
import { evaluatePasswordRules } from "../lib/permissions";

export const ResetPasswordPage: React.FC = () => {
  const { updatePassword, clearRecovery, signOut, configured } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const cardRef = useRef<HTMLElement>(null);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useStaggerChildren(cardRef, ":scope > *", { y: 8, duration: 0.28, stagger: 0.045 });

  const rules = evaluatePasswordRules(password);
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setError(null);
    if (!rules.allValid) {
      setError("Please satisfy all password requirements.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    const err = await updatePassword(password);
    setSubmitting(false);
    if (err) {
      setError(err);
      return;
    }
    setDone(true);
  };

  const handleContinue = async () => {
    clearRecovery();
    await signOut();
    navigate("/login");
  };

  const ruleItems = [
    { key: "len", met: rules.minLength, label: "At least 8 characters" },
    { key: "num", met: rules.hasNumber, label: "One number" },
    { key: "upp", met: rules.hasUppercase, label: "One uppercase letter" },
    { key: "spc", met: rules.hasSpecial, label: "One special character" },
  ];

  return (
    <div className="cw-reset-shell">
      <div className="cw-auth-theme-toggle" style={{ zIndex: 2 }}>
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
      </div>

      <div className="cw-reset-logo">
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

      <div className="cw-reset-card-wrap">
        {/* Vector shield + padlock emblem (theme-aware via CSS vars) */}
        <div className="cw-reset-emblem" aria-hidden="true">
          <svg width="84" height="72" viewBox="0 0 84 72" fill="none">
            <path
              d="M42 6L66 15V34C66 49 55 60 42 66C29 60 18 49 18 34V15L42 6Z"
              fill="var(--brand-primary-soft)"
              stroke="var(--brand-primary)"
              strokeWidth="2.5"
              strokeLinejoin="round"
            />
            <rect x="31" y="32" width="22" height="17" rx="4" fill="var(--text-heading)" />
            <path
              d="M36 32V27C36 23.7 38.7 21 42 21C45.3 21 48 23.7 48 27V32"
              stroke="var(--text-heading)"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
            <circle cx="42" cy="39" r="2.2" fill="var(--bg-card)" />
            <rect x="40.9" y="40" width="2.2" height="4.2" rx="1" fill="var(--bg-card)" />
            <path d="M71 10L74 5M76 17L82 16M75 23L79 26" stroke="var(--brand-primary)" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </div>

        <section ref={cardRef} className="cw-reset-card" aria-label="Set a New Password">
          <h1 className="cw-reset-title">Set a New Password</h1>
          <p className="cw-reset-subtitle">
            Create a strong password for your admin account.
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

          {done ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
              <Alert tone="success" title="Password updated">
                Your administrator password has been changed successfully. Sign in with your new
                password to continue.
              </Alert>
              <Button variant="primary" size="lg" className="cw-login-submit" onClick={() => void handleContinue()}>
                Continue to Sign In
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleSubmit(e)}
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}
              noValidate
            >
              <FormError message={error} />

              <FormField label="New password" htmlFor="reset-new-password">
                <PasswordInput
                  id="reset-new-password"
                  autoComplete="new-password"
                  leadingIcon={<Lock size={15} />}
                  invalid={submitted && !rules.allValid}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter new password"
                  disabled={!configured || submitting}
                  style={{ height: 42 }}
                />
              </FormField>

              <FormField
                label="Confirm password"
                htmlFor="reset-confirm-password"
                error={mismatch || (submitted && !confirmPassword) ? "Passwords must match." : null}
              >
                <PasswordInput
                  id="reset-confirm-password"
                  autoComplete="new-password"
                  leadingIcon={<Lock size={15} />}
                  invalid={mismatch || (submitted && !confirmPassword)}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  disabled={!configured || submitting}
                  style={{ height: 42 }}
                />
              </FormField>

              <div className="cw-pw-rules" aria-label="Password requirements">
                {ruleItems.map((rule) => (
                  <div key={rule.key} className={`cw-pw-rule${rule.met ? " is-met" : ""}`}>
                    {rule.met ? <CheckCircle2 size={15} aria-hidden="true" /> : <Circle size={15} aria-hidden="true" />}
                    <span>{rule.label}</span>
                  </div>
                ))}
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                disabled={!configured}
                leftIcon={<Check size={17} />}
                className="cw-login-submit"
              >
                {submitting ? "Updating..." : "Reset Password"}
              </Button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};
