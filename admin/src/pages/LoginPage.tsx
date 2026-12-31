import React, { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../theme/ThemeContext";
import { Button, IconButton } from "../components/ui/index";
import { FormError, FormField, PasswordInput, TextInput } from "../components/forms";
import { Alert } from "../components/feedback";

export const LoginPage: React.FC = () => {
  const { signIn, configured, authError } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const nextErrors: { email?: string; password?: string } = {};
    if (!email.trim()) nextErrors.email = "Administrator email is required.";
    if (!password) nextErrors.password = "Password is required.";
    setFieldErrors(nextErrors);
    if (nextErrors.email || nextErrors.password) return;

    setSubmitting(true);
    const err = await signIn(email, password);
    setSubmitting(false);
    if (err) setError(err);
  };

  return (
    <div className="cw-auth-screen">
      <div className="cw-auth-theme-toggle">
        <IconButton
          label={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={toggleTheme}
        >
          {resolvedTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </IconButton>
      </div>

      <div className="cw-auth-card">
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "var(--space-2)", marginBottom: "var(--space-5)" }}>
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
          <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>
            Restricted operator sign-in
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", marginBottom: "var(--space-4)" }}>
          {!configured && (
            <Alert tone="warning" title="Authentication not configured">
              Missing <span className="cw-mono">VITE_SUPABASE_URL</span> or{" "}
              <span className="cw-mono">VITE_SUPABASE_PUBLISHABLE_KEY</span> in{" "}
              <span className="cw-mono">admin/.env</span>.
            </Alert>
          )}
          <FormError message={error || authError} />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }} noValidate>
          <FormField label="Administrator Email" htmlFor="admin-email" required error={fieldErrors.email}>
            <TextInput
              id="admin-email"
              type="email"
              autoComplete="email"
              invalid={Boolean(fieldErrors.email)}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@cowatch.grkone.in"
              disabled={!configured || submitting}
            />
          </FormField>

          <FormField label="Password" htmlFor="admin-password" required error={fieldErrors.password}>
            <PasswordInput
              id="admin-password"
              autoComplete="current-password"
              invalid={Boolean(fieldErrors.password)}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              disabled={!configured || submitting}
            />
          </FormField>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={submitting}
            disabled={!configured}
            style={{ width: "100%" }}
          >
            {submitting ? "Verifying..." : "Sign In"}
          </Button>
        </form>
      </div>
    </div>
  );
};
