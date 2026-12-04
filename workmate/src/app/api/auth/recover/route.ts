// Reset a forgotten password with a one-time recovery code. Works without
// email delivery. Codes are stored hashed and rate-limited in the database.
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sha256, normalizeRecoveryCode } from "@/lib/crypto";
import { json, fail, sameOrigin, EMAIL_RE, validPassword } from "@/lib/http";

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
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body.code === "string" ? normalizeRecoveryCode(body.code) : "";
  if (!EMAIL_RE.test(email) || code.length < 8) return fail("Enter your email and a recovery code.");
  if (!validPassword(body.newPassword)) return fail("Use a new password of at least 10 characters.");

  const r = await admin.rpc("wm_consume_recovery_code", { p_email: email, p_code_hash: sha256(code) });
  if (r.error) {
    if (r.error.message.includes("TOO_MANY_ATTEMPTS")) return fail("Too many attempts. Wait an hour and try again.", 429);
    return fail("Recovery failed.", 500);
  }
  const uid = r.data as string | null;
  if (!uid) {
    await new Promise((res) => setTimeout(res, 600));
    return fail("That email and recovery code do not match.", 403);
  }
  const upd = await admin.auth.admin.updateUserById(uid, { password: body.newPassword as string });
  if (upd.error) return fail("The code was accepted but the password could not be changed: " + upd.error.message, 500);
  return json({ ok: true });
}
