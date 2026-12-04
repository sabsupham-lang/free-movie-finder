import "server-only";
import { randomBytes } from "node:crypto";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "./supabase/server";

/** Relying party (the site the passkey belongs to), from the request's host. */
export function relyingParty(req: Request): { rpID: string; origin: string } {
  const fixed = process.env.WORKMATE_ORIGIN; // optional override, e.g. https://workmate.example.com
  if (fixed) {
    const u = new URL(fixed);
    return { rpID: u.hostname, origin: u.origin };
  }
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || new URL(req.url).host;
  const proto = (req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.replace(":", "")).split(",")[0].trim();
  const origin = `${proto === "http" ? "http" : "https"}://${host}`;
  return { rpID: new URL(origin).hostname, origin };
}

export const b64url = {
  encode: (b: Uint8Array) => isoBase64URL.fromBuffer(b as Uint8Array<ArrayBuffer>),
  decode: (s: string) => isoBase64URL.toBuffer(s),
};

/** A random password nobody ever sees (accounts sign in with passkeys only). */
export function unusablePassword(): string {
  return randomBytes(32).toString("base64url");
}

/** Internal sign-in address for an account. Never shown and never emailed. */
export function internalEmail(handle: string, domain: string): string {
  return `wm-${handle.toLowerCase()}@${domain}`;
}
export const INTERNAL_EMAIL_DOMAINS = ["workmate.invalid", "example.com"];

/**
 * Starts a Supabase session for a user who just proved who they are with a
 * passkey. Uses a one-time token generated with the service key and redeemed
 * immediately on the server; nothing is emailed. Sets the session cookies.
 */
export async function startSession(admin: SupabaseClient, email: string): Promise<boolean> {
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) return false;
  const sb = await supabaseServer();
  if (!sb) return false;
  const { error } = await sb.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  return !error;
}

export function deviceNameFrom(req: Request): string {
  const ua = req.headers.get("user-agent") || "";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Android/.test(ua)) return "Android";
  if (/Windows/.test(ua)) return "Windows";
  return "Passkey";
}
