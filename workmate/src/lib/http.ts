import "server-only";
import { NextResponse } from "next/server";

export const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const fail = (message: string, status = 400) => json({ error: message }, status);

/** Reject cross-site form posts: the request must come from this site. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetch from older Safari may omit it; cookies are SameSite=Lax
  try {
    return new URL(origin).host === new URL(req.url).host || new URL(origin).host === req.headers.get("x-forwarded-host");
  } catch {
    return false;
  }
}

export const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$/;

export function validPassword(p: unknown): p is string {
  return typeof p === "string" && p.length >= 10 && p.length <= 128;
}
