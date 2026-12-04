"use client";
import Link from "next/link";
import { useState } from "react";
import { useSupabase } from "@/components/ConfigProvider";
import { AuthFrame } from "@/components/AuthFrame";
import { Banner, Field, Spinner } from "@/components/ui";

export default function RecoverPage() {
  const sb = useSupabase();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [emailSent, setEmailSent] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (pw.length < 10) return setMsg({ ok: false, text: "Use a new password of at least 10 characters." });
    setBusy(true);
    const r = await fetch("/api/auth/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim(), code, newPassword: pw }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: j.error ?? "Recovery failed." });
    setMsg({ ok: true, text: "Password changed. That recovery code is now used up." });
    setCode("");
    setPw("");
  }

  async function sendEmail() {
    if (!email.trim()) return setEmailSent("Enter your email above first.");
    const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/auth/callback?next=/reset` });
    setEmailSent(error ? `Couldn't send: ${error.message}` : "If that account exists, a reset email was requested. Email delivery on the free plan is limited and may not arrive — recovery codes always work.");
  }

  return (
    <AuthFrame title="Reset your password" sub="Use one of the recovery codes you saved when you created your account.">
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Email">
          <input className="input" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Recovery code">
          <input className="input font-mono uppercase" autoCapitalize="characters" autoCorrect="off" placeholder="XXXX-XXXX-XXXX" required value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="New password">
          <input className="input" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        {msg && <Banner tone={msg.ok ? "ok" : "danger"} icon={msg.ok ? "check" : "alert"}>{msg.text}</Banner>}
        <button className="btn btn-primary w-full !py-3.5" disabled={busy}>{busy ? <Spinner /> : "Reset password"}</button>
      </form>
      <div className="mt-6 space-y-2 text-sm">
        <button type="button" className="text-muted underline" onClick={sendEmail}>No codes? Try an email reset link instead</button>
        {emailSent && <p className="text-xs text-muted">{emailSent}</p>}
        <p><Link href="/login" className="text-live font-semibold">Back to sign in</Link></p>
      </div>
    </AuthFrame>
  );
}
