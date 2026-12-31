/**
 * Deprecated shim retained per repository no-delete policy.
 * The CoWatch Admin Panel uses opaque backend-owned HttpOnly cookie sessions
 * (`cw_admin_sid`) via `admin/src/lib/auth.ts` and has zero Supabase Auth dependency.
 */
export const isSupabaseConfigured = false;
export const adminAuth = null;

export async function getAdminAccessToken(): Promise<string | null> {
  return null;
}
