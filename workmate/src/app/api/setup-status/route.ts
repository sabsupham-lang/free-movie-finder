import { supabaseAdmin } from "@/lib/supabase/admin";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = supabaseAdmin();
  if (!admin) return json({ configured: false, ownerExists: false, setupCodeConfigured: false });
  const r = await admin.rpc("wm_setup_status");
  if (r.error) return json({ configured: true, databaseReady: false, ownerExists: false, setupCodeConfigured: (process.env.WORKMATE_SETUP_CODE || "").length >= 12 });
  const s = r.data as { owner_exists: boolean; users: number; max_users: number };
  return json({
    configured: true,
    databaseReady: true,
    ownerExists: s.owner_exists,
    full: s.users >= s.max_users,
    setupCodeConfigured: (process.env.WORKMATE_SETUP_CODE || "").length >= 12,
  });
}
