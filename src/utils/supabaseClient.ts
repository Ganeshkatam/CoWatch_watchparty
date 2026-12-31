import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import config from "../config.js";
import { adaptCustomUser, authClient, isCustomAuthEnabled } from "./authClient.js";

const supabaseUrl = config.VITE_SUPABASE_URL;
const supabaseKey = config.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.warn("Supabase URL or Publishable Key is missing from configuration.");
}

// Singleton: survive Vite HMR reloads so only one GoTrueClient exists per browser tab.
// Store ONLY the guarded Proxy under a non-enumerable Symbol (never expose rawSupabase globally).
// Note: Client-side proxy guards are developer ergonomics only; RLS and backend authorization
// are the actual security boundary.
const SUPABASE_HMR_KEY = Symbol.for("cowatch.supabase.client");
const globalStore = globalThis as unknown as Record<symbol, SupabaseClient | undefined>;

function createGuardedSupabaseClient(): SupabaseClient {
  const rawClient = createClient(
    supabaseUrl || "https://placeholder.supabase.co",
    supabaseKey || "placeholder-anon-key"
  );

  return new Proxy(rawClient, {
    get(target, prop, receiver) {
      if (prop === "from" || prop === "rpc" || prop === "schema") {
        throw new Error(
          `CLIENT_DATABASE_ACCESS_FORBIDDEN: Direct database method supabase.${String(prop)}() is strictly prohibited on the client. Use CoWatch server APIs instead.`
        );
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

// Runtime guard: strictly prohibit PostgREST database access from the client
export const supabase: SupabaseClient =
  globalStore[SUPABASE_HMR_KEY] ?? (globalStore[SUPABASE_HMR_KEY] = createGuardedSupabaseClient());

export function getCachedSupabaseUser(): User | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const val = window.localStorage.getItem(key);
        if (val && val !== "{}" && val !== "null") {
          const parsed = JSON.parse(val);
          const user = parsed?.user ?? parsed?.currentSession?.user;
          if (user && user.id) {
            return user as User;
          }
        }
      }
    }
  } catch (e) {
    return null;
  }
  return null;
}

export function getCachedSupabaseToken(): string | undefined {
  if (typeof window === "undefined" || !window.localStorage) return undefined;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const val = window.localStorage.getItem(key);
        if (val && val !== "{}" && val !== "null") {
          const parsed = JSON.parse(val);
          const token = parsed?.access_token ?? parsed?.currentSession?.access_token;
          if (token && typeof token === "string") {
            return token;
          }
        }
      }
    }
  } catch (e) {
    return undefined;
  }
  return undefined;
}

export function hasCachedSupabaseToken(): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  return Boolean(getCachedSupabaseToken());
}

export async function safeGetSession(timeoutMs = 4000) {
  if (isCustomAuthEnabled()) {
    try {
      const session = await Promise.race([
        authClient.getSession(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
      ]);
      if (!session) {
        return { data: { session: null }, error: null };
      }
      return {
        data: {
          session: {
            access_token: "",
            user: adaptCustomUser(session.user) as unknown as User,
          },
        },
        error: null,
      };
    } catch (err) {
      return { data: { session: null }, error: err as Error };
    }
  }
  try {
    const sessionPromise = supabase.auth.getSession();
    const timeoutPromise = new Promise<{ data: { session: null }; error: Error }>((resolve) =>
      setTimeout(() => resolve({ data: { session: null }, error: new Error("Session timeout") }), timeoutMs)
    );
    return await Promise.race([sessionPromise, timeoutPromise]);
  } catch (err) {
    return { data: { session: null }, error: err as Error };
  }
}

export async function getCurrentUser(): Promise<{ data: { user: User | null }; error: Error | null }> {
  if (isCustomAuthEnabled()) {
    try {
      const session = await authClient.getSession();
      return {
        data: { user: session ? (adaptCustomUser(session.user) as unknown as User) : null },
        error: null,
      };
    } catch (err) {
      return { data: { user: null }, error: err as Error };
    }
  }
  const { data, error } = await supabase.auth.getUser();
  return { data: { user: data.user }, error };
}

export async function getAccessToken(timeoutMs = 2500): Promise<string | undefined> {
  if (isCustomAuthEnabled()) {
    // Custom auth uses HttpOnly cw_sid cookie; no client-readable bearer token exists.
    return undefined;
  }
  try {
    const { data } = await safeGetSession(timeoutMs);
    if (data.session?.access_token) {
      return data.session.access_token;
    }
    return getCachedSupabaseToken();
  } catch (err) {
    console.warn("Failed to get access token, using cached token:", err);
    return getCachedSupabaseToken();
  }
}