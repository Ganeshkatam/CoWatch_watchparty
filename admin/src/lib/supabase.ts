import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || "";
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "";

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

const rawClient = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: "cowatch-admin-auth",
      },
    })
  : null;

/**
 * Auth-only Supabase wrapper.
 * Direct database, RPC, and storage calls are intentionally not exposed in the admin browser app;
 * every privileged operation must flow through the authorized Express /api/admin/* endpoints.
 */
export const adminAuth = rawClient?.auth ?? null;

export async function getAdminAccessToken(): Promise<string | null> {
  if (!adminAuth) return null;
  const { data } = await adminAuth.getSession();
  return data.session?.access_token ?? null;
}
