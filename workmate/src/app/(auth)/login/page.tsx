"use client";
import { useEffect, useState } from "react";
import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useIsConfigured } from "@/components/ConfigProvider";
import { AuthFrame } from "@/components/AuthFrame";
import { Banner, Spinner } from "@/components/ui";

export default function LoginPage() {
  const configured = useIsConfigured();
  return configured ? <Login /> : <AuthFrame title="Not connected yet">WORKMATE isn&apos;t connected to its database yet.</AuthFrame>;
}

function Login() {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [supported, setSupported] = useState(true);
  useEffect(() => setSupported(browserSupportsWebAuthn()), []);

  async function signIn() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/passkey/login/options", { method: "POST" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not start sign-in.");
      let response;
      try {
        response = await startAuthentication({ optionsJSON: j.options });
      } catch (e) {
        throw new Error((e as Error).name === "NotAllowedError" ? "Face ID was cancelled, or this phone has no WORKMATE passkey." : (e as Error).message);
      }
      const v = await fetch("/api/passkey/login/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challengeId: j.challengeId, response }) });
      const vj = await v.json();
      if (!v.ok) throw new Error(vj.error || "Sign-in failed.");
      window.location.href = "/";
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Sign in" sub="Welcome back.">
      {!supported ? (
        <Banner tone="warn" icon="alert">This browser can&apos;t use Face ID passkeys. Open WORKMATE in Safari on your iPhone.</Banner>
      ) : (
        <div className="space-y-4">
          <button className="btn btn-primary w-full !py-4 !text-lg" onClick={signIn} disabled={busy}>{busy ? <Spinner /> : "Sign in with Face ID"}</button>
          {err && <Banner tone="danger" icon="alert">{err}</Banner>}
        </div>
      )}
      <p className="mt-6 text-sm text-muted">Invite only. New here? Open the invitation link you were sent.</p>
    </AuthFrame>
  );
}
