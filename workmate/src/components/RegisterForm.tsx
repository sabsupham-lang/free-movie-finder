"use client";
import { useEffect, useState } from "react";
import { startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { Banner, Field, Spinner } from "./ui";

/** Creates an account with just a name and Face ID (a passkey). */
export function RegisterForm({ kind, token, setupCode }: { kind: "owner" | "invite"; token?: string; setupCode?: string }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(browserSupportsWebAuthn()), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!name.trim()) return setErr("Enter your name.");
    setBusy(true);
    try {
      const r = await fetch("/api/passkey/register/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, token, setupCode, displayName: name.trim(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not start sign-up.");
      let response;
      try {
        response = await startRegistration({ optionsJSON: j.options });
      } catch (e) {
        const n = (e as Error).name;
        throw new Error(n === "NotAllowedError" ? "Face ID was cancelled. Tap the button to try again." : "Your phone couldn't create a passkey: " + (e as Error).message);
      }
      const v = await fetch("/api/passkey/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: j.challengeId, response }),
      });
      const vj = await v.json();
      if (!v.ok) throw new Error(vj.error || "Sign-up failed.");
      window.location.href = vj.signedIn ? "/settings?welcome=1" : "/login";
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  if (!supported)
    return <Banner tone="warn" icon="alert">This browser can&apos;t use Face ID passkeys. Open the link in Safari on your iPhone (iOS 16 or newer).</Banner>;

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Your name">
        <input className="input" autoComplete="given-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {err && <Banner tone="danger" icon="alert">{err}</Banner>}
      <button className="btn btn-primary w-full !py-3.5" disabled={busy}>{busy ? <Spinner /> : "Create account with Face ID"}</button>
      <p className="text-xs text-muted">
        No password. Your iPhone saves a secure passkey for WORKMATE in your iCloud Keychain, so you sign in with Face ID — even on a new phone signed in to the same Apple ID.
      </p>
    </form>
  );
}
