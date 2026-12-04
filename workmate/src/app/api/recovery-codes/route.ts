// Signed-in user: replace my recovery codes. The new codes are shown once.
import { currentUser } from "@/lib/supabase/server";
import { newRecoveryCode, sha256 } from "@/lib/crypto";
import { json, fail, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const { sb, user } = await currentUser();
  if (!sb || !user) return fail("Sign in first.", 401);
  const codes = Array.from({ length: 8 }, newRecoveryCode);
  const { error } = await sb.rpc("replace_recovery_codes", { p_hashes: codes.map(sha256) });
  if (error) return fail("Could not create recovery codes.", 500);
  return json({ codes });
}
