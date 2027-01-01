import config from "../config.js";

const API_BASE = (config.VITE_SERVER_HOST || "").replace(/\/+$/, "");
const AUTH_CHANNEL_NAME = "cowatch-auth-sync";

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

export function isCustomAuthEnabled(): boolean {
  return config.VITE_AUTH_ENGINE === "custom";
}

export function setCsrfToken(token: string | null | undefined): void {
  inMemoryCsrfToken = token || null;
}

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken || readCookie("cw_csrf");
}

function broadcastAuthEvent(type: "login" | "logout"): void {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
      ch.postMessage({ type, at: Date.now() });
      ch.close();
    }
  } catch {
    // ignore environments without BroadcastChannel
  }
}

export function subscribeAuthSync(onEvent: (type: "login" | "logout") => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
  ch.onmessage = (ev) => {
    const t = ev?.data?.type;
    if (t === "login" || t === "logout") onEvent(t);
  };
  return () => ch.close();
}

export interface CustomAuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  metadata: Record<string, unknown>;
  lastSignInAt: string | null;
  createdAt: string;
}

export function adaptCustomUser(user: CustomAuthUser) {
  return {
    id: user.id,
    email: user.email,
    email_confirmed_at: user.emailVerified ? (user.lastSignInAt || user.createdAt) : null,
    user_metadata: user.metadata || {},
    created_at: user.createdAt,
    last_sign_in_at: user.lastSignInAt,
    app_metadata: { provider: "custom", providers: ["custom"] },
    aud: "authenticated",
    role: "authenticated",
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Wrapper around `fetch` that attaches `credentials: "include"` and the `x-csrf-token`
 * synchronizer header on state-changing requests when `VITE_AUTH_ENGINE=custom`.
 * Leaves `supabase` mode completely unchanged.
 */
export function authAwareFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  if (!isCustomAuthEnabled()) {
    return fetch(input, init);
  }
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (!SAFE_METHODS.has(method) && !headers.has("x-csrf-token")) {
    const csrf = getCsrfToken();
    if (csrf) {
      headers.set("x-csrf-token", csrf);
    }
  }
  return fetch(input, {
    ...init,
    credentials: init.credentials ?? "include",
    headers,
  });
}

export class CustomerAuthError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "CustomerAuthError";
    this.status = status;
    this.code = code;
  }
}

export async function authFetch<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; csrf?: boolean } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const csrfToken = options.csrf !== false && method !== "GET" ? getCsrfToken() : null;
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
    throw new CustomerAuthError(msg, res.status, code);
  }
  return data as T;
}

export const authClient = {
  async register(input: {
    email: string;
    password: string;
    dateOfBirth: string;
    displayName?: string;
    username?: string;
    termsAgreed?: boolean;
  }) {
    return authFetch<{ status: "verification_sent" }>("/api/auth/register", {
      method: "POST",
      body: input,
      csrf: false,
    });
  },

  async login(email: string, password: string) {
    const res = await authFetch<{
      user: CustomAuthUser;
      csrfToken: string;
      mfaPending?: boolean;
      mfaEnrolled?: boolean;
    }>("/api/auth/login", {
      method: "POST",
      body: { email: email.trim(), password },
      csrf: false,
    });
    setCsrfToken(res.csrfToken);
    if (!res.mfaPending) {
      broadcastAuthEvent("login");
    }
    return res;
  },

  async verifyMfa(method: "totp" | "recovery_code", code: string) {
    const res = await authFetch<{ user: CustomAuthUser; csrfToken: string; mfaPending: false }>("/api/auth/mfa/verify", {
      method: "POST",
      body: { method, code: code.trim() },
    });
    setCsrfToken(res.csrfToken);
    broadcastAuthEvent("login");
    return res;
  },

  async logout() {
    try {
      await authFetch("/api/auth/logout", { method: "POST" });
    } finally {
      setCsrfToken(null);
      broadcastAuthEvent("logout");
    }
  },

  async logoutAll() {
    try {
      await authFetch("/api/auth/logout-all", { method: "POST" });
    } finally {
      setCsrfToken(null);
      broadcastAuthEvent("logout");
    }
  },

  async getSession() {
    try {
      const res = await authFetch<{
        user: CustomAuthUser;
        sessionId: string;
        idleExpiresAt: string;
        absExpiresAt: string;
        csrfToken?: string;
      }>("/api/auth/session");
      if (res?.csrfToken) {
        setCsrfToken(res.csrfToken);
      }
      return res;
    } catch (err) {
      if (err instanceof CustomerAuthError && err.status === 401) return null;
      throw err;
    }
  },

  async listSessions() {
    return authFetch<{
      sessions: Array<{
        id: string;
        audience: string;
        ipAddress: string | null;
        userAgent: string | null;
        lastSeenAt: string;
        createdAt: string;
        idleExpiresAt: string;
        current: boolean;
      }>;
    }>("/api/auth/sessions");
  },

  async revokeSession(sessionId: string) {
    return authFetch<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  },

  async verifyEmail(token: string) {
    return authFetch<{ verified: true; user: CustomAuthUser }>("/api/auth/email/verify", {
      method: "POST",
      body: { token: token.trim() },
      csrf: false,
    });
  },

  async resendVerification(email: string) {
    return authFetch<{ sent: true }>("/api/auth/email/resend", {
      method: "POST",
      body: { email: email.trim() },
      csrf: false,
    });
  },

  async forgotPassword(email: string) {
    return authFetch<{ sent: true }>("/api/auth/password/forgot", {
      method: "POST",
      body: { email: email.trim(), audience: "customer" },
      csrf: false,
    });
  },

  async resetPassword(token: string, password: string) {
    return authFetch<{ reset: true }>("/api/auth/password/reset", {
      method: "POST",
      body: { token: token.trim(), password },
      csrf: false,
    });
  },

  async changePassword(currentPassword: string, newPassword: string) {
    return authFetch<{ changed: true }>("/api/auth/password/change", {
      method: "POST",
      body: { currentPassword, newPassword, audience: "customer" },
    });
  },

  getGoogleSignInUrl(): string {
    return `${API_BASE}/api/auth/google/start`;
  },
};
