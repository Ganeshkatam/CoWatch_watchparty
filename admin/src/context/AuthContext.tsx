import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { adminAuth, isSupabaseConfigured } from "../lib/supabase";
import { adminFetch, AdminApiError } from "../lib/api";
import type { AdminPermission, AdminPrincipal } from "../types";

interface AuthContextValue {
  loading: boolean;
  principal: AdminPrincipal | null;
  authError: string | null;
  isDenied: boolean;
  isRecovery: boolean;
  configured: boolean;
  hasPermission: (perm: AdminPermission) => boolean;
  refreshPrincipal: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<string | null>;
  requestPasswordReset: (email: string) => Promise<string | null>;
  resendVerification: (email: string) => Promise<string | null>;
  updatePassword: (newPassword: string) => Promise<string | null>;
  clearRecovery: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [principal, setPrincipal] = useState<AdminPrincipal | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isDenied, setIsDenied] = useState(false);
  const [isRecovery, setIsRecovery] = useState(
    () => typeof window !== "undefined" && window.location.pathname === "/reset-password",
  );

  const loadPrincipal = useCallback(async () => {
    if (!adminAuth) {
      setPrincipal(null);
      setIsDenied(false);
      setLoading(false);
      return;
    }

    const { data } = await adminAuth.getSession();
    if (!data.session) {
      setPrincipal(null);
      setIsDenied(false);
      setAuthError(null);
      setLoading(false);
      return;
    }

    try {
      const me = await adminFetch<AdminPrincipal>("/api/admin/me");
      setPrincipal(me);
      setIsDenied(false);
      setAuthError(null);
    } catch (err) {
      setPrincipal(null);
      if (err instanceof AdminApiError && err.status === 403) {
        setIsDenied(true);
        setAuthError(err.message);
      } else if (err instanceof AdminApiError && err.status === 401) {
        await adminAuth.signOut();
        setIsDenied(false);
        setAuthError(null);
      } else {
        setIsDenied(false);
        setAuthError(err instanceof Error ? err.message : "Failed to verify admin session");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrincipal();
    if (!adminAuth) return;
    const { data } = adminAuth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsRecovery(true);
        setLoading(false);
        return;
      }
      if (!session) {
        setPrincipal(null);
        setIsDenied(false);
        setLoading(false);
      } else {
        void loadPrincipal();
      }
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, [loadPrincipal]);

  const signIn = async (email: string, password: string): Promise<string | null> => {
    if (!adminAuth) return "Supabase environment variables are not configured.";
    setLoading(true);
    setAuthError(null);
    setIsDenied(false);
    const { error } = await adminAuth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setLoading(false);
      return error.message;
    }
    await loadPrincipal();
    return null;
  };

  const requestPasswordReset = async (email: string): Promise<string | null> => {
    if (!adminAuth) return "Authentication environment variables are not configured.";
    const trimmed = email.trim();
    if (!trimmed) return "Enter your administrator email address.";
    const redirectTo =
      typeof window !== "undefined" ? `${window.location.origin}/reset-password` : undefined;
    const { error } = await adminAuth.resetPasswordForEmail(trimmed, { redirectTo });
    if (error) return error.message;
    return null;
  };

  const resendVerification = async (email: string): Promise<string | null> => {
    if (!adminAuth) return "Authentication environment variables are not configured.";
    const trimmed = email.trim();
    if (!trimmed) return "No administrator email address available.";
    const { error } = await adminAuth.resend({
      type: "signup",
      email: trimmed,
      options: {
        emailRedirectTo:
          typeof window !== "undefined" ? `${window.location.origin}/login` : undefined,
      },
    });
    if (error) return error.message;
    return null;
  };

  const updatePassword = async (newPassword: string): Promise<string | null> => {
    if (!adminAuth) return "Authentication environment variables are not configured.";
    const { error } = await adminAuth.updateUser({ password: newPassword });
    if (error) return error.message;
    return null;
  };

  const clearRecovery = useCallback(() => setIsRecovery(false), []);

  const signOut = async (): Promise<void> => {
    if (adminAuth) {
      await adminAuth.signOut();
    }
    setPrincipal(null);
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
        authError,
        isDenied,
        isRecovery,
        configured: isSupabaseConfigured,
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
