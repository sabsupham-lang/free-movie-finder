"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSupabase, useIsConfigured } from "@/components/ConfigProvider";
import { AuthFrame } from "@/components/AuthFrame";
import { Banner, Field, Spinner } from "@/components/ui";

export default function LoginPage() {
  const configured = useIsConfigured();
  return configured ? <Login /> : <AuthFrame title="Not connected yet">WORKMATE isn&apos;t connected to its database yet.</AuthFrame>;
}

function Login() {
  const sb = useSupabase();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ownerMissing, setOwnerMissing] = useState(false);

  useEffect(() => {
    fetch("/api/setup-status").then((r) => r.json()).then((s) => setOwnerMissing(s.databaseReady && !s.ownerExists)).catch(() => {});
    if (new URLSearchParams(location.search).get("error") === "link") setErr("That link is invalid or expired.");
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      setErr(/invalid/i.test(error.message) ? "Email or password is incorrect." : error.message);
      return;
    }
    window.location.href = "/";
  }

  return (
    <AuthFrame title="Sign in" sub="Welcome back.">
      {ownerMissing && (
        <div className="mb-4">
          <Banner tone="info" icon="user">
            No accounts exist yet. <Link className="underline font-semibold" href="/setup">Create the owner account</Link>.
          </Banner>
        </div>
      )}
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Email">
          <input className="input" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {err && <Banner tone="danger" icon="alert">{err}</Banner>}
        <button className="btn btn-primary w-full !py-3.5" disabled={busy}>{busy ? <Spinner /> : "Sign in"}</button>
      </form>
      <div className="mt-6 flex justify-between text-sm">
        <Link href="/recover" className="text-live font-semibold">Forgot password?</Link>
        <span className="text-muted">Invite only</span>
      </div>
    </AuthFrame>
  );
}
