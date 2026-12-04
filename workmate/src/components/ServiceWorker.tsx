"use client";
import { useEffect, useState } from "react";

/** Registers the service worker and offers a reload when a new version is ready. */
export function ServiceWorker() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    let reg: ServiceWorkerRegistration | undefined;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((r) => {
      reg = r;
      if (r.waiting && navigator.serviceWorker.controller) setWaiting(r.waiting);
      r.addEventListener("updatefound", () => {
        const nw = r.installing;
        nw?.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) setWaiting(nw);
        });
      });
    });
    let reloading = false;
    const onChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onChange);
    const check = () => reg?.update().catch(() => {});
    document.addEventListener("visibilitychange", check);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onChange);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  if (!waiting) return null;
  return (
    <div className="fixed inset-x-3 top-3 z-[60] card p-3 flex items-center gap-3 fade-in no-print" style={{ marginTop: "env(safe-area-inset-top)" }}>
      <div className="text-sm flex-1">A new version of WORKMATE is ready.</div>
      <button className="btn btn-primary !py-2" onClick={() => waiting.postMessage("SKIP_WAITING")}>
        Update
      </button>
    </div>
  );
}
