"use client";
import { useState } from "react";
import { Banner, Icon } from "./ui";

export function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <Banner tone="warn" icon="lock">
        Save these codes now — they are shown only once. Each code can reset your password one time if you forget it. Keep them private (e.g. in your Notes app or password manager).
      </Banner>
      <div className="card-2 p-3 grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-sm tnum select-all">
        {codes.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
      <button
        className="btn btn-ghost w-full"
        onClick={async () => {
          await navigator.clipboard.writeText("WORKMATE recovery codes\n" + codes.join("\n"));
          setCopied(true);
        }}
      >
        <Icon name={copied ? "check" : "download"} size={18} /> {copied ? "Copied" : "Copy codes"}
      </button>
    </div>
  );
}
