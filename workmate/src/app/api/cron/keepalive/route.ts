// Daily database touch so the free Supabase project is not paused for
// inactivity. Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET".
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return fail("Unauthorized", 401);
  const admin = supabaseAdmin();
  if (!admin) return fail("Not configured", 503);
  const r = await admin.rpc("wm_ping");
  return json({ ok: !r.error, at: new Date().toISOString() });
}
