// For a signed-in user: add another passkey (e.g. a second phone or iPad).
// POST {step:"options"} then POST {step:"verify", challengeId, response}.
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentUser } from "@/lib/supabase/server";
import { json, fail, sameOrigin } from "@/lib/http";
import { relyingParty, b64url, deviceNameFrom } from "@/lib/passkey";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const admin = supabaseAdmin();
  if (!admin) return fail("WORKMATE is not connected to its database yet.", 503);
  const { user } = await currentUser();
  if (!user) return fail("Sign in first.", 401);
  let body: { step?: string; challengeId?: string; response?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request");
  }
  const { rpID, origin } = relyingParty(req);

  if (body.step === "options") {
    const ids = await admin.rpc("wm_passkey_ids", { p_user_id: user.id });
    const name = (user.user_metadata?.display_name as string) || "WORKMATE";
    const options = await generateRegistrationOptions({
      rpName: "WORKMATE",
      rpID,
      userName: name,
      userDisplayName: name,
      attestationType: "none",
      excludeCredentials: ((ids.data as string[]) ?? []).map((id) => ({ id })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    const put = await admin.rpc("wm_challenge_put", { p_challenge: options.challenge, p_purpose: "add", p_user_id: user.id, p_payload: {} });
    if (put.error) return fail("Try again in a few minutes.", 429);
    return json({ challengeId: put.data, options });
  }

  if (body.step === "verify" && typeof body.challengeId === "string" && body.response) {
    const taken = await admin.rpc("wm_challenge_take", { p_id: body.challengeId, p_purpose: "add" });
    const ch = taken.data as { challenge: string; user_id: string } | null;
    if (taken.error || !ch || ch.user_id !== user.id) return fail("That took too long. Please try again.", 400);
    try {
      const v = await verifyRegistrationResponse({
        response: body.response as Parameters<typeof verifyRegistrationResponse>[0]["response"],
        expectedChallenge: ch.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!v.verified) return fail("Face ID could not be confirmed.", 400);
      const c = v.registrationInfo.credential;
      const saved = await admin.rpc("wm_passkey_add", {
        p_user_id: user.id,
        p_id: c.id,
        p_public_key: b64url.encode(c.publicKey),
        p_counter: c.counter,
        p_transports: c.transports ?? [],
        p_device_name: deviceNameFrom(req),
      });
      if (saved.error) return fail(saved.error.message.includes("TOO_MANY") ? "You already have 10 passkeys." : "The passkey could not be saved.", 400);
      return json({ ok: true });
    } catch {
      return fail("Face ID could not be confirmed.", 400);
    }
  }
  return fail("Invalid request");
}
