import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicSupabaseConfig } from "../env";

/** Service-role client. Server-only: bypasses RLS, so use only for the narrow
 *  onboarding / recovery operations that are themselves locked to service_role. */
export function supabaseAdmin() {
  const cfg = publicSupabaseConfig();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  if (!cfg || !key) return null;
  return createClient(cfg.url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
