import { supabaseAdmin } from "@/lib/supabase/admin";
import { sha256 } from "@/lib/crypto";
import { json, fail, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const admin = supabaseAdmin();
  if (!admin) return json({ valid: false, configured: false });
  const { token } = (await req.json().catch(() => ({}))) as { token?: string };
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return json({ valid: false, configured: true });
  const r = await admin.rpc("wm_check_invitation", { p_token_hash: sha256(token) });
  return json({ valid: r.data === true, configured: true });
}
