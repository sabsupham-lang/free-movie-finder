"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useIsConfigured } from "@/components/ConfigProvider";
import { AuthFrame } from "@/components/AuthFrame";
import { RegisterForm } from "@/components/RegisterForm";
import { Banner, Spinner } from "@/components/ui";

type Status = { configured: boolean; databaseReady?: boolean; ownerExists: boolean; setupCodeConfigured: boolean };

export default function SetupPage() {
  const configured = useIsConfigured();
  const [st, setSt] = useState<Status | null>(null);
  const [code, setCode] = useState("");
  useEffect(() => {
    // The setup code travels in the link's # part, so it never reaches server logs.
    setCode(decodeURIComponent(location.hash.replace(/^#/, "")).trim());
    fetch("/api/setup-status").then((r) => r.json()).then(setSt).catch(() => setSt({ configured: false, ownerExists: false, setupCodeConfigured: false }));
  }, []);

  if (!configured || (st && !st.configured)) {
    return (
      <AuthFrame title="Almost there" sub="WORKMATE is deployed but not yet connected to its database.">
        <Banner tone="info" icon="alert">
          The owner needs to connect the free Supabase database in Vercel (Storage → Supabase). Once connected and redeployed, this page lets you create the first account.
        </Banner>
      </AuthFrame>
    );
  }
  if (!st) return <AuthFrame title="Set up WORKMATE"><Spinner /></AuthFrame>;
  if (!st.databaseReady) return <AuthFrame title="Database not ready"><Banner tone="warn" icon="alert">The database is connected but its tables are missing. Redeploy to run migrations.</Banner></AuthFrame>;
  if (st.ownerExists)
    return (
      <AuthFrame title="Already set up">
        <p className="text-sm text-muted">The owner account already exists. If you were invited, open the invitation link you received. Otherwise, <Link href="/login" className="text-live font-semibold">sign in</Link>.</p>
      </AuthFrame>
    );
  if (!st.setupCodeConfigured)
    return <AuthFrame title="Setup code missing"><Banner tone="warn" icon="alert">The owner setup code hasn&apos;t been configured on the server (WORKMATE_SETUP_CODE).</Banner></AuthFrame>;
  if (!code)
    return (
      <AuthFrame title="Use your setup link">
        <Banner tone="info" icon="lock">Open the exact owner setup link you were given. It only works once, to create the first account.</Banner>
      </AuthFrame>
    );
  return (
    <AuthFrame title="Create the owner account" sub="You'll be able to invite one more person after this.">
      <RegisterForm kind="owner" setupCode={code} />
    </AuthFrame>
  );
}
