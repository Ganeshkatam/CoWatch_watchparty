/**
 * Legacy compatibility shim — Supabase JS SDK and frontend Supabase credentials
 * have been removed from `web/`. All authentication uses backend-owned HttpOnly
 * cookies (`cw_sid`) via `authClient.ts`.
 */
import { adaptCustomUser, authClient } from "./authClient.js";

export interface User {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  user_metadata: Record<string, any>;
  app_metadata: Record<string, any>;
  created_at?: string;
  last_sign_in_at?: string | null;
  aud?: string;
  role?: string;
  identities?: Array<Record<string, unknown>>;
}

const forbiddenProxy = new Proxy({} as Record<PropertyKey, unknown>, {
  get(_target, prop) {
    if (prop === "from" || prop === "rpc" || prop === "schema" || prop === "storage") {
      throw new Error(
        `CLIENT_DATABASE_ACCESS_FORBIDDEN: Direct database method supabase.${String(prop)}() is strictly prohibited on the client. Use CoWatch server APIs instead.`,
      );
    }
    if (prop === "auth" || prop === "channel" || prop === "removeChannel") {
      throw new Error(
        `SUPABASE_AUTH_REMOVED: Legacy Supabase client method supabase.${String(prop)} is disabled. Use authClient / server APIs instead.`,
      );
    }
    return undefined;
  },
});

export const supabase = forbiddenProxy as any;

export function getCachedSupabaseUser(): User | null {
  return null;
}

export function getCachedSupabaseToken(): string | undefined {
  return undefined;
}

export function hasCachedSupabaseToken(): boolean {
  return false;
}

export async function safeGetSession(timeoutMs = 4000): Promise<{
  data: { session: { access_token: string; user: User } | null };
  error: Error | null;
}> {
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
          user: adaptCustomUser(session.user) as User,
        },
      },
      error: null,
    };
  } catch (err) {
    return { data: { session: null }, error: err as Error };
  }
}

export async function getCurrentUser(): Promise<{ data: { user: User | null }; error: Error | null }> {
  try {
    const session = await authClient.getSession();
    return {
      data: { user: session ? (adaptCustomUser(session.user) as User) : null },
      error: null,
    };
  } catch (err) {
    return { data: { user: null }, error: err as Error };
  }
}

export async function getAccessToken(_timeoutMs = 2500): Promise<string | undefined> {
  // Custom auth uses HttpOnly cw_sid cookie; no client-readable bearer token exists.
  return undefined;
}
