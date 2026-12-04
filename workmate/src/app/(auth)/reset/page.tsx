"use client";
import { useState } from "react";
import { useSupabase } from "@/components/ConfigProvider";
import { AuthFrame } from "@/components/AuthFrame";
import { Banner, Field, Spinner } from "@/components/ui";

// Reached from an emailed reset link (after /auth/callback created a session).
export default function ResetPage() {
  const sb = useSupabase();
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 10) return setMsg({ ok: false, text: "Use at least 10 characters." });
    setBusy(true);
    const { error } = await sb.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    window.location.href = "/";
  }
  return (
    <AuthFrame title="Choose a new password">
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="New password">
          <input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
        {msg && <Banner tone={msg.ok ? "ok" : "danger"} icon="alert">{msg.text}</Banner>}
        <button className="btn btn-primary w-full" disabled={busy}>{busy ? <Spinner /> : "Save password"}</button>
      </form>
    </AuthFrame>
  );
}
