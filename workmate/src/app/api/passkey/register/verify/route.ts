// Step 2 of creating an account: verify the new passkey, create the account
// (registration is still authorized by the database), save the passkey and
// sign the person in. No password, no email.
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { json, fail, sameOrigin } from "@/lib/http";
import { relyingParty, b64url, unusablePassword, internalEmail, INTERNAL_EMAIL_DOMAINS, startSession, deviceNameFrom } from "@/lib/passkey";

export const dynamic = "force-dynamic";

const KNOWN: Record<string, string> = {
  OWNER_ALREADY_EXISTS: "The owner account already exists. Ask the owner for an invitation link.",
  INVITATION_INVALID: "This invitation link is invalid, expired or already used. Ask for a new one.",
  USER_LIMIT_REACHED: "WORKMATE already has its two accounts.",
};

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const admin = supabaseAdmin();
  if (!admin) return fail("WORKMATE is not connected to its database yet.", 503);
  let body: { challengeId?: string; response?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request");
  }
  if (typeof body.challengeId !== "string" || !body.response) return fail("Invalid request");

  const taken = await admin.rpc("wm_challenge_take", { p_id: body.challengeId, p_purpose: "register" });
  const ch = taken.data as { challenge: string; payload: { kind: string; tokenHash: string | null; displayName: string; timeZone: string; handle: string } } | null;
  if (taken.error || !ch) return fail("That took too long. Please try again.", 400);

  const { rpID, origin } = relyingParty(req);
  let info;
  try {
    const v = await verifyRegistrationResponse({
      response: body.response as Parameters<typeof verifyRegistrationResponse>[0]["response"],
      expectedChallenge: ch.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!v.verified) return fail("Face ID could not be confirmed. Please try again.", 400);
    info = v.registrationInfo;
  } catch {
    return fail("Face ID could not be confirmed. Please try again.", 400);
  }

  const p = ch.payload;
  let userId: string | null = null;
  let email = "";
  for (const domain of INTERNAL_EMAIL_DOMAINS) {
    email = internalEmail(p.handle, domain);
    const prep = await admin.rpc("wm_prepare_registration", { p_email: email, p_kind: p.kind, p_token_hash: p.tokenHash });
    if (prep.error) {
      const code = Object.keys(KNOWN).find((k) => prep.error!.message.includes(k));
      return fail(code ? KNOWN[code] : "Registration is not available.", 403);
    }
    const created = await admin.auth.admin.createUser({
      email,
      password: unusablePassword(),
      email_confirm: true,
      user_metadata: { display_name: p.displayName, time_zone: p.timeZone },
    });
    if (created.data?.user) {
      userId = created.data.user.id;
      break;
    }
    // If the auth server refuses this internal address format, try the next one.
    if (!/email/i.test(created.error?.message ?? "")) break;
  }
  if (!userId) return fail("The account could not be created. Nothing was used up; please try again.", 500);

  const saved = await admin.rpc("wm_passkey_add", {
    p_user_id: userId,
    p_id: info.credential.id,
    p_public_key: b64url.encode(info.credential.publicKey),
    p_counter: info.credential.counter,
    p_transports: info.credential.transports ?? [],
    p_device_name: deviceNameFrom(req),
  });
  if (saved.error) {
    await admin.auth.admin.deleteUser(userId);
    return fail("The passkey could not be saved. Please try again.", 500);
  }
  const signedIn = await startSession(admin, email);
  return json({ ok: true, signedIn });
}
