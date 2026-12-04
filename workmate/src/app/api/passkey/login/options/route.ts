// Sign in, step 1: a one-time challenge for Face ID. The phone picks the
// WORKMATE passkey it has saved; no username needed.
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail, sameOrigin } from "@/lib/http";
import { relyingParty } from "@/lib/passkey";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const admin = supabaseAdmin();
  if (!admin) return fail("WORKMATE is not connected to its database yet.", 503);
  const { rpID } = relyingParty(req);
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
  const put = await admin.rpc("wm_challenge_put", { p_challenge: options.challenge, p_purpose: "login", p_user_id: null, p_payload: {} });
  if (put.error) return fail("Too many sign-in attempts right now. Try again in a few minutes.", 429);
  return json({ challengeId: put.data, options });
}
