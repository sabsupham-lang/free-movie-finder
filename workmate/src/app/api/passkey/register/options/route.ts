// Step 1 of creating an account: check the owner setup link or invitation,
// then hand the phone a passkey challenge. Nothing is created yet.
import { randomBytes } from "node:crypto";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sha256, safeEqual } from "@/lib/crypto";
import { json, fail, sameOrigin } from "@/lib/http";
import { relyingParty } from "@/lib/passkey";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const admin = supabaseAdmin();
  if (!admin) return fail("WORKMATE is not connected to its database yet.", 503);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request");
  }
  const kind = body.kind === "owner" ? "owner" : body.kind === "invite" ? "invite" : null;
  const displayName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 60) : "";
  const timeZone = typeof body.timeZone === "string" ? body.timeZone.slice(0, 64) : "America/New_York";
  if (!kind) return fail("Invalid request");
  if (!displayName) return fail("Enter your name.");

  let tokenHash: string | null = null;
  const status = await admin.rpc("wm_setup_status");
  if (status.error) return fail("WORKMATE's database is not ready yet.", 503);
  const st = status.data as { owner_exists: boolean; users: number; max_users: number };
  if (st.users >= st.max_users) return fail("WORKMATE already has its two accounts.", 403);

  if (kind === "owner") {
    if (st.owner_exists) return fail("The owner account already exists. Ask the owner for an invitation link.", 403);
    const expected = process.env.WORKMATE_SETUP_CODE || "";
    if (expected.length < 12) return fail("The owner setup link has not been configured on the server.", 503);
    if (typeof body.setupCode !== "string" || !safeEqual(body.setupCode.trim(), expected)) {
      await new Promise((r) => setTimeout(r, 800));
      return fail("This setup link is not valid. Use the exact link you were given.", 403);
    }
  } else {
    if (typeof body.token !== "string" || body.token.length < 20 || body.token.length > 100) return fail("This invitation link is invalid, expired or already used.", 403);
    tokenHash = sha256(body.token);
    const ok = await admin.rpc("wm_check_invitation", { p_token_hash: tokenHash });
    if (ok.error || ok.data !== true) return fail("This invitation link is invalid, expired or already used. Ask for a new one.", 403);
  }

  const { rpID } = relyingParty(req);
  const handle = randomBytes(16);
  const options = await generateRegistrationOptions({
    rpName: "WORKMATE",
    rpID,
    userName: displayName,
    userDisplayName: displayName,
    userID: handle,
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const put = await admin.rpc("wm_challenge_put", {
    p_challenge: options.challenge,
    p_purpose: "register",
    p_user_id: null,
    p_payload: { kind, tokenHash, displayName, timeZone, handle: handle.toString("hex") },
  });
  if (put.error) return fail("Too many sign-up attempts right now. Try again in a few minutes.", 429);
  return json({ challengeId: put.data, options });
}
