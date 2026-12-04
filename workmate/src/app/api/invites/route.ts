// Owner only: create a one-time invitation link for the second person.
import { currentUser } from "@/lib/supabase/server";
import { newInviteToken, sha256 } from "@/lib/crypto";
import { json, fail, sameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return fail("Bad origin", 403);
  const { sb, user } = await currentUser();
  if (!sb || !user) return fail("Sign in first.", 401);
  const token = newInviteToken();
  const { data, error } = await sb.rpc("create_invitation", { p_token_hash: sha256(token), p_valid_hours: 72 });
  if (error) {
    if (error.message.includes("ONLY_OWNER_CAN_INVITE")) return fail("Only the owner account can invite.", 403);
    if (error.message.includes("USER_LIMIT_REACHED")) return fail("WORKMATE already has its two accounts.", 409);
    return fail("Could not create the invitation.", 500);
  }
  const fwdHost = req.headers.get("x-forwarded-host");
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const origin = fwdHost ? `${fwdProto === "http" ? "http" : "https"}://${fwdHost}` : new URL(req.url).origin;
  return json({ url: `${origin}/join#${token}`, expiresAt: (data as { expires_at: string }).expires_at });
}
