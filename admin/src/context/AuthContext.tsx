import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  adminForgotPassword,
  adminGetSession,
  adminLoginStep1,
  adminLogout,
  adminResendVerification,
  adminResetPassword,
  isAdminApiConfigured,
  sanitizeAdminReturnTo,
  setAdminCsrfToken,
} from "../lib/auth";
import { adminFetch, AdminApiError, setAdminUnauthorizedHandler } from "../lib/api";
import type { AdminPermission, AdminPrincipal } from "../types";

interface AuthContextValue {
  loading: boolean;
  principal: AdminPrincipal | null;
  mfaPending: boolean;
  mfaEnrolled: boolean;
  recoveryCodes: string[];
  setRecoveryCodes: (codes: string[]) => void;
  authError: string | null;
  isDenied: boolean;
  isRecovery: boolean;
  configured: boolean;
  hasPermission: (perm: AdminPermission) => boolean;
  refreshPrincipal: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null; mfaPending?: boolean; mfaEnrolled?: boolean }>;
  requestPasswordReset: (email: string) => Promise<string | null>;
  resendVerification: (email: string) => Promise<string | null>;
  updatePassword: (newPassword: string) => Promise<string | null>;
  clearRecovery: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [principal, setPrincipal] = useState<AdminPrincipal | null>(null);
  const [mfaPending, setMfaPending] = useState(false);
  const [mfaEnrolled, setMfaEnrolled] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isDenied, setIsDenied] = useState(false);
  const [isRecovery, setIsRecovery] = useState(
    () => typeof window !== "undefined" && window.location.pathname === "/reset-password",
  );
  const checkInFlightRef = useRef(false);
  const principalRef = useRef<AdminPrincipal | null>(null);
  const expiryHandledRef = useRef(false);
  const signingOutRef = useRef(false);

  useEffect(() => {
    principalRef.current = principal;
    if (principal) {
      expiryHandledRef.current = false;
    }
  }, [principal]);

  const handleSessionExpired = useCallback(() => {
    if (signingOutRef.current || expiryHandledRef.current || !principalRef.current) return;
    expiryHandledRef.current = true;
    setAdminCsrfToken(null);
    principalRef.current = null;
    setPrincipal(null);
    setMfaPending(false);
    setRecoveryCodes([]);
    setIsDenied(false);
    setAuthError(null);
    const currentPath =
      typeof window !== "undefined"
        ? sanitizeAdminReturnTo(`${window.location.pathname}${window.location.search}`)
        : null;
    const target = currentPath
      ? `/session-expired?next=${encodeURIComponent(currentPath)}`
      : "/session-expired";
    navigate(target, { replace: true });
  }, [navigate]);

  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      handleSessionExpired();
    });
    return () => setAdminUnauthorizedHandler(null);
  }, [handleSessionExpired]);

  const loadPrincipal = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (silent && checkInFlightRef.current) return;
    checkInFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const session = await adminGetSession();
      if (!session) {
        if (principalRef.current && !signingOutRef.current) {
          handleSessionExpired();
          return;
        }
        setPrincipal(null);
        setMfaPending(false);
        setIsDenied(false);
        setAuthError(null);
        return;
      }
      if (session.mfaPending) {
        setPrincipal(null);
        setMfaPending(true);
        if (typeof session.mfaEnrolled === "boolean") {
          setMfaEnrolled(session.mfaEnrolled);
        }
        setIsDenied(false);
        setAuthError(null);
        return;
      }
      const me = await adminFetch<AdminPrincipal>("/api/admin/me", { skipAuthRedirect: true });
      setPrincipal(me);
      setMfaPending(false);
      setMfaEnrolled(true);
      setIsDenied(false);
      setAuthError(null);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401 && principalRef.current && !signingOutRef.current) {
        handleSessionExpired();
        return;
      }
      setPrincipal(null);
      if (err instanceof AdminApiError && err.status === 403) {
        setIsDenied(true);
        setAuthError(err.message);
      } else if (err instanceof AdminApiError && err.status === 401) {
        setMfaPending(false);
        setIsDenied(false);
        setAuthError(null);
      } else {
        setIsDenied(false);
        setAuthError(err instanceof Error ? err.message : "Failed to verify admin session");
      }
    } finally {
      checkInFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [handleSessionExpired]);

  useEffect(() => {
    void loadPrincipal();
  }, [loadPrincipal]);

  // Silently re-check session when returning to a tab on /login so sign-ins from another tab auto-redirect.
  useEffect(() => {
    if (typeof window === "undefined" || principal) return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState !== "visible") return;
      const path = window.location.pathname.replace(/\/+$/, "") || "/";
      if (path !== "/login") return;
      void loadPrincipal({ silent: true });
    };
    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);
    return () => {
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
    };
  }, [principal, loadPrincipal]);

  const signIn = async (
    email: string,
    password: string,
  ): Promise<{ error: string | null; mfaPending?: boolean; mfaEnrolled?: boolean }> => {
    setAuthError(null);
    setIsDenied(false);
    try {
      const res = await adminLoginStep1(email, password);
      setMfaPending(res.mfaPending);
      setMfaEnrolled(res.mfaEnrolled);
      if (!res.mfaPending) {
        await loadPrincipal();
      }
      return { error: null, mfaPending: res.mfaPending, mfaEnrolled: res.mfaEnrolled };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Unable to sign in." };
    }
  };

  const requestPasswordReset = async (email: string): Promise<string | null> => {
    const trimmed = email.trim();
    if (!trimmed) return "Enter your administrator email address.";
    try {
      await adminForgotPassword(trimmed);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Failed to send reset link.";
    }
  };

  const resendVerification = async (email: string): Promise<string | null> => {
    const trimmed = email.trim();
    if (!trimmed) return "No administrator email address available.";
    try {
      await adminResendVerification(trimmed);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Failed to resend verification link.";
    }
  };

  const updatePassword = async (newPassword: string): Promise<string | null> => {
    try {
      const token =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("token") || ""
          : "";
      if (!token) return "Missing password reset token. Request a new reset link.";
      await adminResetPassword(token, newPassword);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Failed to update password.";
    }
  };

  const clearRecovery = useCallback(() => setIsRecovery(false), []);

  const signOut = async (): Promise<void> => {
    signingOutRef.current = true;
    try {
      await adminLogout();
    } catch {
      // ignore network error on logout
    } finally {
      signingOutRef.current = false;
    }
    expiryHandledRef.current = false;
    principalRef.current = null;
    setPrincipal(null);
    setMfaPending(false);
    setRecoveryCodes([]);
    setIsDenied(false);
    setAuthError(null);
  };

  const hasPermission = (perm: AdminPermission): boolean => {
    return Boolean(principal?.permissions.includes(perm));
  };

  return (
    <AuthContext.Provider
      value={{
        loading,
        principal,
        mfaPending,
        mfaEnrolled,
        recoveryCodes,
        setRecoveryCodes,
        authError,
        isDenied,
        isRecovery,
        configured: isAdminApiConfigured,
        hasPermission,
        refreshPrincipal: loadPrincipal,
        signIn,
        requestPasswordReset,
        resendVerification,
        updatePassword,
        clearRecovery,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
