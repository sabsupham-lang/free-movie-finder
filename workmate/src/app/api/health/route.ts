import { supabaseAdmin } from "@/lib/supabase/admin";
import { publicSupabaseConfig } from "@/lib/env";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  const configured = !!publicSupabaseConfig();
  const admin = supabaseAdmin();
  let database = false;
  if (admin) database = !(await admin.rpc("wm_ping")).error;
  return json({ app: "WORKMATE", version: "1.0.0", configured, database, serviceKey: !!admin });
}
