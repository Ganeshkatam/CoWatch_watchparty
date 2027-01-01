import React, { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Monitor, Moon, RefreshCw, ShieldCheck, Sun } from "lucide-react";
import { adminVerifyMfa } from "../lib/auth";
import { useAuth } from "../context/AuthContext";
import { useTheme, type ThemePreference } from "../theme/ThemeContext";
import { useStaggerChildren } from "../theme/motion";
import { Button, SegmentedControl } from "../components/ui/index";
import { Alert, useToast } from "../components/feedback";

const DIGIT_COUNT = 6;

export const TwoFactorVerifyPage: React.FC = () => {
  const { refreshPrincipal, configured, signOut } = useAuth();
  const { preference, setPreference } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const contentRef = useRef<HTMLElement>(null);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const [searchParams, setSearchParams] = useSearchParams();
  const mode: "totp" | "recovery_code" =
    searchParams.get("mode") === "recovery_code" ? "recovery_code" : "totp";
  const setMode = (next: "totp" | "recovery_code") => {
    const params = new URLSearchParams(searchParams);
    if (next === "totp") params.delete("mode");
    else params.set("mode", next);
    setSearchParams(params, { replace: true });
  };
  const [digits, setDigits] = useState<string[]>(Array(DIGIT_COUNT).fill(""));
  const [recoveryCode, setRecoveryCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useStaggerChildren(contentRef, ":scope > *", { y: 10, duration: 0.28, stagger: 0.045 });

  const code = digits.join("");

  const handleChange = (idx: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      setDigits((prev) => prev.map((d, i) => (i === idx ? "" : d)));
      return;
    }
    const next = [...digits];
    let cursor = idx;
    for (const ch of cleaned) {
      if (cursor >= DIGIT_COUNT) break;
      next[cursor] = ch;
      cursor++;
    }
    setDigits(next);
    inputRefs.current[Math.min(cursor, DIGIT_COUNT - 1)]?.focus();
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowLeft" && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === "ArrowRight" && idx < DIGIT_COUNT - 1) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "totp") {
      if (code.length !== DIGIT_COUNT) {
        setError("Enter all 6 digits from your authenticator app.");
        return;
      }
      setSubmitting(true);
      try {
        await adminVerifyMfa("totp", code);
        await refreshPrincipal();
        toast.success("Two-factor verification successful.");
        navigate("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Invalid verification code.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const trimmed = recoveryCode.trim();
    if (!trimmed) {
      setError("Enter one of your single-use recovery codes.");
      return;
    }
    setSubmitting(true);
    try {
      await adminVerifyMfa("recovery_code", trimmed);
      await refreshPrincipal();
      toast.success("Signed in using a recovery code.");
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid recovery code.");
    } finally {
      setSubmitting(false);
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
            void signOut().catch(() => undefined).finally(() => navigate("/login"));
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

      <main className="cw-otp-main">
        <section ref={contentRef} className="cw-otp-card" aria-label="Enter Verification Code">
          <div className="cw-otp-emblem" aria-hidden="true">
            <svg width="84" height="84" viewBox="0 0 84 84" fill="none">
              <circle cx="42" cy="42" r="40" fill="var(--brand-primary-soft)" />
              <path
                d="M42 18L61 25V40C61 52 52.5 61 42 66C31.5 61 23 52 23 40V25L42 18Z"
                stroke="var(--brand-primary)"
                strokeWidth="3.5"
                strokeLinejoin="round"
              />
              <rect x="33" y="39" width="18" height="14" rx="3" fill="var(--brand-primary)" />
              <path
                d="M37 39V34.5C37 31.8 39.2 29.5 42 29.5C44.8 29.5 47 31.8 47 34.5V39"
                stroke="var(--brand-primary)"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx="42" cy="45" r="1.8" fill="var(--bg-surface)" />
              <rect x="41.1" y="45.8" width="1.8" height="3.4" rx="0.9" fill="var(--bg-surface)" />
            </svg>
          </div>

          <h1 className="cw-otp-title">
            {mode === "totp" ? "Enter Verification Code" : "Use Recovery Code"}
          </h1>
          <p className="cw-otp-subtitle">
            {mode === "totp"
              ? "Open your authenticator app and enter the 6-digit code."
              : "Enter one of your single-use recovery codes saved during 2FA setup."}
          </p>

          {!configured && (
            <Alert tone="warning" title="Authentication not configured">
              Missing <span className="cw-mono">VITE_API_URL</span> in <span className="cw-mono">admin/.env</span>.
            </Alert>
          )}
          {error && <Alert tone="danger">{error}</Alert>}

          <form onSubmit={(e) => void handleSubmit(e)} className="cw-otp-form" noValidate>
            {mode === "totp" ? (
              <div className="cw-otp-grid" role="group" aria-label="6-digit verification code">
                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={idx === 0 ? "one-time-code" : "off"}
                    maxLength={6}
                    aria-label={`Digit ${idx + 1}`}
                    value={digit}
                    onChange={(e) => handleChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    className={`cw-otp-box cw-mono${digit ? " is-filled" : ""}`}
                    disabled={!configured || submitting}
                  />
                ))}
              </div>
            ) : (
              <input
                type="text"
                autoComplete="off"
                aria-label="Recovery code"
                placeholder="XXXX-XXXX"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                className="cw-input cw-mono"
                style={{ maxWidth: 380, textAlign: "center", letterSpacing: "0.08em" }}
                disabled={!configured || submitting}
              />
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={submitting}
              disabled={!configured}
              leftIcon={<ShieldCheck size={17} />}
              className="cw-login-submit"
              style={{ maxWidth: 380 }}
            >
              {submitting ? "Verifying..." : "Verify & Continue"}
            </Button>
          </form>

          <button
            type="button"
            className="cw-link-btn cw-otp-alt"
            onClick={() => {
              setError(null);
              setMode(mode === "totp" ? "recovery_code" : "totp");
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {mode === "totp" ? "Use a recovery code" : "Use authenticator app code"}
          </button>
        </section>
      </main>
    </div>
  );
};
