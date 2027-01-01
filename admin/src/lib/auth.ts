const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:8080").replace(/\/+$/, "");

let inMemoryCsrfToken: string | null = null;

function readCookie(name: string): string | null {
  if (typeof document === "undefined" || !document.cookie) return null;
  for (const part of document.cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim()) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function setAdminCsrfToken(token: string | null | undefined): void {
  inMemoryCsrfToken = token || null;
}

export function getAdminCsrfToken(): string | null {
  return inMemoryCsrfToken || readCookie("cw_admin_csrf");
}

const EXCLUDED_RETURN_PATHS = new Set([
  "/login",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/setup-2fa",
  "/verify-2fa",
  "/recovery-codes",
  "/session-expired",
  "/access-denied",
]);

export function sanitizeAdminReturnTo(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  const pathname = trimmed.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  if (EXCLUDED_RETURN_PATHS.has(pathname)) return null;
  return trimmed;
}

export interface AdminAuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  metadata: Record<string, unknown>;
  lastSignInAt: string | null;
  createdAt: string;
}

export interface AdminSessionStatus {
  user: AdminAuthUser;
  role: string | null;
  mfaPending: boolean;
  mfaEnrolled?: boolean;
  mfaVerifiedAt: string | null;
  sessionId: string;
  idleExpiresAt: string;
  absExpiresAt: string;
  csrfToken?: string;
}

export class AdminAuthError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "AdminAuthError";
    this.status = status;
    this.code = code;
  }
}

async function authRequest<T>(
  path: string,
  options: { method?: "GET" | "POST" | "DELETE"; body?: unknown; csrf?: boolean } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const csrfToken = options.csrf !== false && method !== "GET" ? getAdminCsrfToken() : null;
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: "include",
    headers: {
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const isJson = (res.headers.get("content-type") || "").includes("application/json");
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const msg =
      data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    const code =
      data && typeof data === "object" && "code" in data && typeof (data as { code: unknown }).code === "string"
        ? (data as { code: string }).code
        : undefined;
    throw new AdminAuthError(msg, res.status, code);
  }
  return data as T;
}

export const isAdminApiConfigured = Boolean(import.meta.env.VITE_API_URL || typeof window !== "undefined");

export async function adminLoginStep1(email: string, password: string) {
  const res = await authRequest<{
    user: AdminAuthUser;
    csrfToken: string;
    mfaPending: boolean;
    mfaEnrolled: boolean;
    role: string | null;
  }>("/api/admin/auth/login", {
    method: "POST",
    body: { email: email.trim(), password },
    csrf: false,
  });
  setAdminCsrfToken(res.csrfToken);
  return res;
}

export async function adminVerifyMfa(method: "totp" | "recovery_code", code: string) {
  const res = await authRequest<{
    user: AdminAuthUser;
    csrfToken: string;
    role: string | null;
    mfaPending: boolean;
  }>("/api/admin/auth/mfa/verify", {
    method: "POST",
    body: { method, code: code.trim() },
  });
  setAdminCsrfToken(res.csrfToken);
  return res;
}

export async function adminGetSession(): Promise<AdminSessionStatus | null> {
  try {
    const res = await authRequest<AdminSessionStatus>("/api/admin/auth/session");
    if (res?.csrfToken) {
      setAdminCsrfToken(res.csrfToken);
    }
    return res;
  } catch (err) {
    if (err instanceof AdminAuthError && err.status === 401) return null;
    throw err;
  }
}

export async function adminLogout(): Promise<void> {
  try {
    await authRequest("/api/admin/auth/logout", { method: "POST" });
  } finally {
    setAdminCsrfToken(null);
  }
}

export async function adminForgotPassword(email: string): Promise<void> {
  await authRequest("/api/auth/password/forgot", {
    method: "POST",
    body: { email: email.trim(), audience: "admin" },
    csrf: false,
  });
}

export async function adminResetPassword(token: string, newPassword: string): Promise<void> {
  await authRequest("/api/auth/password/reset", {
    method: "POST",
    body: { token: token.trim(), password: newPassword },
    csrf: false,
  });
}

export async function adminResendVerification(email: string): Promise<void> {
  await authRequest("/api/auth/email/resend", {
    method: "POST",
    body: { email: email.trim() },
    csrf: false,
  });
}

export async function adminEnrollTotp(deviceName = "CoWatch Admin") {
  return authRequest<{ authenticatorId: string; secret: string; otpauthUri: string }>(
    "/api/auth/mfa/totp/enroll",
    { method: "POST", body: { audience: "admin", deviceName } },
  );
}

export async function adminConfirmTotp(code: string) {
  const res = await authRequest<{
    verified: true;
    recoveryCodes: string[];
    csrfToken?: string;
  }>("/api/auth/mfa/totp/verify", {
    method: "POST",
    body: { audience: "admin", code: code.trim() },
  });
  if (res.csrfToken) setAdminCsrfToken(res.csrfToken);
  return res;
}

export async function adminRegenerateRecoveryCodes() {
  return authRequest<{ recoveryCodes: string[] }>("/api/auth/mfa/recovery-codes/regenerate", {
    method: "POST",
    body: { audience: "admin" },
  });
}
