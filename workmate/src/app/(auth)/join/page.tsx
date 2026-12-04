"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthFrame } from "@/components/AuthFrame";
import { RegisterForm } from "@/components/RegisterForm";
import { Banner, Spinner } from "@/components/ui";

export default function JoinPage() {
  const [token, setToken] = useState<string | null>(null);
  const [valid, setValid] = useState<boolean | null>(null);
  useEffect(() => {
    // The token travels in the URL fragment, so it never reaches server logs.
    const t = decodeURIComponent(location.hash.replace(/^#/, ""));
    setToken(t);
    if (!t) return setValid(false);
    fetch("/api/join-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: t }) })
      .then((r) => r.json())
      .then((j) => setValid(!!j.valid))
      .catch(() => setValid(false));
  }, []);

  if (valid === null) return <AuthFrame title="Checking your invitation…"><Spinner /></AuthFrame>;
  if (!valid || !token)
    return (
      <AuthFrame title="Invitation not valid">
        <Banner tone="warn" icon="alert">This invitation link is invalid, expired, or has already been used. Ask for a new link.</Banner>
        <p className="text-sm mt-4"><Link href="/login" className="text-live font-semibold">Already have an account? Sign in</Link></p>
      </AuthFrame>
    );
  return (
    <AuthFrame title="You're invited" sub="Create your own private WORKMATE account. Nobody else — including the person who invited you — can see your pay, shifts or earnings.">
      <RegisterForm kind="invite" token={token} />
    </AuthFrame>
  );
}
