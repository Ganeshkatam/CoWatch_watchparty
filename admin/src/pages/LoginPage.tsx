import React, { useState } from "react";
import { Shield } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export const LoginPage: React.FC = () => {
  const { signIn, configured, authError } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter both email and password.");
      return;
    }
    setSubmitting(true);
    const err = await signIn(email, password);
    setSubmitting(false);
    if (err) setError(err);
  };

  return (
    <div className="center-screen">
      <div className="login-card">
        <div className="row-gap" style={{ marginBottom: 18 }}>
          <div className="brand-mark">
            <Shield size={16} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>CoWatch Platform Admin</div>
            <div className="brand-sub">Restricted operator sign-in</div>
          </div>
        </div>

        {!configured && (
          <div className="alert alert-warning">
            Missing <code>VITE_SUPABASE_URL</code> or <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>. Configure{" "}
            <code>admin/.env</code> to enable sign-in.
          </div>
        )}

        {(error || authError) && <div className="alert alert-error">{error || authError}</div>}

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="field">
            <label htmlFor="admin-email">Administrator Email</label>
            <input
              id="admin-email"
              className="input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@example.com"
              disabled={!configured || submitting}
            />
          </div>
          <div className="field">
            <label htmlFor="admin-password">Password</label>
            <input
              id="admin-password"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              disabled={!configured || submitting}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%", marginTop: 6 }}
            disabled={!configured || submitting}
          >
            {submitting ? "Verifying..." : "Sign In"}
          </button>
        </form>
      </div>
    </div>
  );
};
