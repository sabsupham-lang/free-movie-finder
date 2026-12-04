// Creates one of the two WORKMATE accounts. Registration is closed by the
// database: this route authorizes a single sign-up (owner setup code, or a
// valid one-time invitation) and then creates the user with the service key.
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sha256, newRecoveryCode, safeEqual } from "@/lib/crypto";
import { json, fail, sameOrigin, EMAIL_RE, validPassword } from "@/lib/http";

export const dynamic = "force-dynamic";

const KNOWN: Record<string, string> = {
  OWNER_ALREADY_EXISTS: "The owner account already exists. Ask the owner for an invitation link.",
  INVITATION_INVALID: "This invitation link is invalid, expired or already used. Ask for a new one.",
  USER_LIMIT_REACHED: "WORKMATE already has its two accounts.",
  INVALID_EMAIL: "Enter a valid email address.",
};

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
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  const displayName = typeof body.displayName === "string" ? body.displayName.trim().slice(0, 60) : "";
  const timeZone = typeof body.timeZone === "string" ? body.timeZone.slice(0, 64) : "America/New_York";
  if (!kind) return fail("Invalid request");
  if (!EMAIL_RE.test(email)) return fail("Enter a valid email address.");
  if (!validPassword(password)) return fail("Use a password of at least 10 characters.");
  if (!displayName) return fail("Enter your name.");

  let tokenHash: string | null = null;
  if (kind === "owner") {
    const expected = process.env.WORKMATE_SETUP_CODE || "";
    if (expected.length < 12) return fail("The owner setup code has not been configured on the server.", 503);
    if (typeof body.setupCode !== "string" || !safeEqual(body.setupCode.trim(), expected)) {
      await new Promise((r) => setTimeout(r, 800));
      return fail("That setup code is not correct.", 403);
    }
  } else {
    if (typeof body.token !== "string" || body.token.length < 20 || body.token.length > 100) return fail(KNOWN.INVITATION_INVALID, 403);
    tokenHash = sha256(body.token);
  }

  const prep = await admin.rpc("wm_prepare_registration", { p_email: email, p_kind: kind, p_token_hash: tokenHash });
  if (prep.error) {
    const code = Object.keys(KNOWN).find((k) => prep.error!.message.includes(k));
    return fail(code ? KNOWN[code] : "Registration is not available.", 403);
  }

  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: displayName, time_zone: timeZone },
  });
  if (created.error || !created.data.user) {
    const msg = created.error?.message ?? "";
    if (/already been registered|already exists/i.test(msg)) return fail("An account with this email already exists. Sign in instead.", 409);
    if (/password/i.test(msg)) return fail(msg, 400);
    return fail("The account could not be created. The invitation was not used; please try again.", 500);
  }

  const codes = Array.from({ length: 8 }, newRecoveryCode);
  const saved = await admin.rpc("wm_set_recovery_codes", { p_user_id: created.data.user.id, p_hashes: codes.map(sha256) });
  return json({ ok: true, recoveryCodes: saved.error ? [] : codes });
}
