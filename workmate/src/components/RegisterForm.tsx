"use client";
import { useState } from "react";
import { useSupabase } from "./ConfigProvider";
import { Banner, Field, Spinner } from "./ui";
import { RecoveryCodes } from "./RecoveryCodes";

export function RegisterForm({ kind, token }: { kind: "owner" | "invite"; token?: string }) {
  const sb = useSupabase();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (password.length < 10) return setErr("Use a password of at least 10 characters.");
    if (password !== password2) return setErr("The passwords don't match.");
    setBusy(true);
    try {
      const r = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          token,
          setupCode,
          email: email.trim(),
          password,
          displayName: name.trim(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Registration failed.");
      setCodes(j.recoveryCodes ?? []);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function continueIn() {
    setBusy(true);
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      setErr("Account created, but sign-in failed: " + error.message + ". Try signing in.");
      return;
    }
    window.location.href = "/settings?welcome=1";
  }

  if (codes) {
    return (
      <div className="space-y-4">
        <Banner tone="ok" icon="check">Your private account is ready.</Banner>
        {codes.length > 0 ? <RecoveryCodes codes={codes} /> : <Banner tone="warn" icon="alert">Recovery codes could not be created. Create them in Settings → Account & security.</Banner>}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
          I saved my recovery codes
        </label>
        {err && <Banner tone="danger" icon="alert">{err}</Banner>}
        <button className="btn btn-primary w-full !py-3.5" disabled={(!saved && codes.length > 0) || busy} onClick={continueIn}>
          {busy ? <Spinner /> : "Continue to WORKMATE"}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3.5">
      <Field label="Your name">
        <input className="input" autoComplete="given-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Email" hint="Used to sign in. WORKMATE never shows it to the other user.">
        <input className="input" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" hint="At least 10 characters.">
        <input className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="Confirm password">
        <input className="input" type="password" autoComplete="new-password" required value={password2} onChange={(e) => setPassword2(e.target.value)} />
      </Field>
      {kind === "owner" && (
        <Field label="Owner setup code" hint="The one-time code from your setup instructions.">
          <input className="input font-mono" autoCapitalize="off" autoCorrect="off" required value={setupCode} onChange={(e) => setSetupCode(e.target.value)} />
        </Field>
      )}
      {err && <Banner tone="danger" icon="alert">{err}</Banner>}
      <button className="btn btn-primary w-full !py-3.5" disabled={busy}>{busy ? <Spinner /> : "Create my account"}</button>
    </form>
  );
}
