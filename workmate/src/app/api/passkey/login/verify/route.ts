// Sign in, step 2: check the Face ID signature against the saved public key,
// then start the session.
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail, sameOrigin } from "@/lib/http";
import { relyingParty, b64url, startSession } from "@/lib/passkey";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const admin = supabaseAdmin();
  if (!admin) return fail("WORKMATE is not connected to its database yet.", 503);
  let body: { challengeId?: string; response?: { id?: string } };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request");
  }
  if (typeof body.challengeId !== "string" || typeof body.response?.id !== "string") return fail("Invalid request");

  const taken = await admin.rpc("wm_challenge_take", { p_id: body.challengeId, p_purpose: "login" });
  const ch = taken.data as { challenge: string } | null;
  if (taken.error || !ch) return fail("That took too long. Please try again.", 400);

  const got = await admin.rpc("wm_passkey_get", { p_id: body.response.id });
  const pk = got.data as { user_id: string; public_key: string; counter: number; transports: string[]; email: string } | null;
  if (got.error || !pk) return fail("This passkey isn't registered with WORKMATE. If you removed your account, ask for a new invitation.", 403);

  const { rpID, origin } = relyingParty(req);
  try {
    const v = await verifyAuthenticationResponse({
      response: body.response as Parameters<typeof verifyAuthenticationResponse>[0]["response"],
      expectedChallenge: ch.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: { id: body.response.id, publicKey: b64url.decode(pk.public_key), counter: Number(pk.counter), transports: pk.transports },
    });
    if (!v.verified) return fail("Face ID could not be confirmed. Please try again.", 403);
    await admin.rpc("wm_passkey_touch", { p_id: body.response.id, p_counter: v.authenticationInfo.newCounter });
  } catch {
    return fail("Face ID could not be confirmed. Please try again.", 403);
  }
  if (!(await startSession(admin, pk.email))) return fail("Signed in, but the session could not be started. Please try again.", 500);
  return json({ ok: true });
}
