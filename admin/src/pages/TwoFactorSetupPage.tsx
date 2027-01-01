import React, { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import QRCode from "react-qr-code";
import { ArrowLeft, CheckCircle2, Mail, Monitor, Moon, QrCode, Sun } from "lucide-react";
import { adminConfirmTotp, adminEnrollTotp } from "../lib/auth";
import { useAuth } from "../context/AuthContext";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, CopyButton, SegmentedControl } from "../components/ui/index";
import { FormError, FormField, TextInput } from "../components/forms";
import { Alert, useToast } from "../components/feedback";

type MfaMethod = "totp" | "email_otp";

interface TotpEnrollment {
  authenticatorId: string;
  otpauthUri: string;
  secret: string;
}

export const TwoFactorSetupPage: React.FC = () => {
  const { principal, configured, setRecoveryCodes, refreshPrincipal, signOut } = useAuth();
  const { preference, setPreference } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const contentRef = useRef<HTMLElement>(null);

  const method: MfaMethod = searchParams.get("method") === "email_otp" ? "email_otp" : "totp";
  const setMethod = (next: MfaMethod) => {
    const params = new URLSearchParams(searchParams);
    if (next === "totp") params.delete("method");
    else params.set("method", next);
    setSearchParams(params, { replace: true });
  };
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);

  useStaggerChildren(contentRef, ":scope > *", { y: 10, duration: 0.3, stagger: 0.05 });

  const skipTarget = principal ? "/" : "/login";

  const handleBackOrSkip = async () => {
    if (!principal) {
      await signOut().catch(() => undefined);
    }
    navigate(skipTarget);
  };

  const handleContinue = async () => {
    setError(null);
    if (method === "email_otp") {
      setError("Email OTP is not permitted as an independent MFA factor when email is also the recovery channel. Use Authenticator App (TOTP).");
      return;
    }
    setSubmitting(true);
    try {
      const data = await adminEnrollTotp("CoWatch Admin");
      setEnrollment({
        authenticatorId: data.authenticatorId,
        otpauthUri: data.otpauthUri,
        secret: data.secret,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start authenticator setup. Ensure you are signed in.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollment) return;
    setError(null);
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await adminConfirmTotp(cleanCode);
      setRecoveryCodes(res.recoveryCodes);
      await refreshPrincipal();
      setEnabled(true);
      toast.success("Two-factor authentication is now enabled.", { title: "2FA enabled" });
      navigate("/recovery-codes", { state: { codes: res.recoveryCodes } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid verification code.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="cw-forgot-shell">
      <header className="cw-forgot-topbar">
        <a
          href={skipTarget}
          className="cw-brand"
          aria-label="CoWatch Admin Panel"
          onClick={(e) => {
            e.preventDefault();
            void handleBackOrSkip();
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
          <Button variant="ghost" size="sm" onClick={() => void handleBackOrSkip()}>
            {principal ? "Skip for now" : "Back to Sign In"}
          </Button>
        </div>
      </header>

      <main className="cw-forgot-grid">
        <section className="cw-login-hero" aria-hidden="true">
          <div className="cw-login-illustration-wrap" style={{ marginTop: 0, maxWidth: 380 }}>
            <img
              src="/brand/mfa-illustration-light.webp"
              alt=""
              className="cw-login-illustration cw-login-illustration-light"
              width={380}
              height={340}
            />
            <img
              src="/brand/mfa-illustration-dark.webp"
              alt=""
              className="cw-login-illustration cw-login-illustration-dark"
              width={380}
              height={340}
            />
          </div>
        </section>

        <section ref={contentRef} className="cw-mfa-content" aria-label="Set Up Two-Factor Authentication">
          <h1 className="cw-verify-title">
            Set Up Two-Factor
            <br />
            Authentication
          </h1>
          <p className="cw-verify-subtitle">
            Add an extra layer of security to your admin account.
          </p>

          {!configured && (
            <Alert tone="warning" title="Authentication not configured">
              Missing <span className="cw-mono">VITE_API_URL</span> in <span className="cw-mono">admin/.env</span>.
            </Alert>
          )}

          {enabled ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", width: "100%" }}>
              <Alert tone="success" title="Two-factor authentication enabled">
                Your authenticator app is now linked to your administrator account.
              </Alert>
              <Button
                variant="primary"
                size="lg"
                leftIcon={<CheckCircle2 size={16} />}
                className="cw-login-submit"
                onClick={() => navigate(skipTarget)}
              >
                Continue to Admin Panel
              </Button>
            </div>
          ) : enrollment ? (
            <form
              onSubmit={(e) => void handleVerify(e)}
              style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", width: "100%" }}
              noValidate
            >
              <FormError message={error} />
              <div className="cw-mfa-qr-card">
                <div className="cw-mfa-qr-frame" role="img" aria-label="Authenticator setup QR code">
                  <QRCode
                    value={enrollment.otpauthUri}
                    size={156}
                    level="M"
                    bgColor="var(--qr-bg)"
                    fgColor="var(--qr-fg)"
                    style={{ display: "block", width: 156, height: 156 }}
                  />
                </div>
                <div className="cw-mfa-qr-details">
                  <div style={{ fontSize: "var(--text-sm)", fontWeight: "var(--weight-medium)", color: "var(--text-heading)" }}>
                    Scan with your authenticator app
                  </div>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    Open Google Authenticator, Authy, 1Password, or Apple Passwords and scan the QR code. Generated locally in your browser — never sent to third parties.
                  </div>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", marginTop: "var(--space-1)" }}>
                    Or enter the setup key manually:
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                    <code className="cw-mono" style={{ wordBreak: "break-all", color: "var(--text-heading)", fontSize: "var(--text-xs)" }}>
                      {enrollment.secret}
                    </code>
                    <CopyButton value={enrollment.secret} label="Copy setup key" />
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                    <code className="cw-mono" style={{ fontSize: "var(--text-xs)", wordBreak: "break-all", color: "var(--text-muted)" }}>
                      {enrollment.otpauthUri}
                    </code>
                    <CopyButton value={enrollment.otpauthUri} label="Copy otpauth URI" />
                  </div>
                </div>
              </div>

              <FormField label="6-digit verification code" htmlFor="mfa-totp-code" required>
                <TextInput
                  id="mfa-totp-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  disabled={submitting}
                  className="cw-mono"
                  style={{ height: 42, letterSpacing: "0.2em" }}
                />
              </FormField>

              <div style={{ display: "flex", gap: "var(--space-2)" }}>
                <Button leftIcon={<ArrowLeft size={15} />} onClick={() => { setEnrollment(null); setError(null); }}>
                  Back
                </Button>
                <Button type="submit" variant="primary" size="lg" loading={submitting} style={{ flex: 1 }}>
                  Verify & Enable
                </Button>
              </div>
            </form>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", width: "100%" }}>
              <FormError message={error} />

              <div className="cw-mfa-options" role="radiogroup" aria-label="Two-factor authentication method">
                <button
                  type="button"
                  role="radio"
                  aria-checked={method === "totp"}
                  className={`cw-mfa-option${method === "totp" ? " is-selected" : ""}`}
                  onClick={() => {
                    setMethod("totp");
                    setError(null);
                  }}
                >
                  <span className="cw-mfa-radio" aria-hidden="true" />
                  <span className="cw-mfa-option-icon" aria-hidden="true">
                    <QrCode size={22} />
                  </span>
                  <span className="cw-mfa-option-text">
                    <span className="cw-mfa-option-title">Authenticator App</span>
                    <span className="cw-mfa-option-desc">Use an app like Google Authenticator or Authy</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={method === "email_otp"}
                  className={`cw-mfa-option${method === "email_otp" ? " is-selected" : ""}`}
                  onClick={() => {
                    setMethod("email_otp");
                    setError(null);
                  }}
                >
                  <span className="cw-mfa-radio" aria-hidden="true" />
                  <span className="cw-mfa-option-icon" aria-hidden="true">
                    <Mail size={22} />
                  </span>
                  <span className="cw-mfa-option-text">
                    <span className="cw-mfa-option-title">Email OTP</span>
                    <span className="cw-mfa-option-desc">Receive a verification code on your email</span>
                  </span>
                </button>
              </div>

              {method === "email_otp" && (
                <Alert tone="info">
                  Email OTP second-factor is planned for the future <span className="cw-mono">app_auth</span>{" "}
                  phase. Choose <strong style={{ color: "var(--text-heading)" }}>Authenticator App</strong> to
                  enable real TOTP 2FA now.
                </Alert>
              )}

              <Button
                variant="primary"
                size="lg"
                loading={submitting}
                disabled={!configured}
                className="cw-login-submit"
                onClick={() => void handleContinue()}
              >
                Continue
              </Button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
