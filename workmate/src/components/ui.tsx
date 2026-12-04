"use client";
import { cloneElement, isValidElement, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";

type IconName = "home" | "clock" | "list" | "chart" | "wallet" | "gear" | "plus" | "x" | "search" | "download" | "edit" | "trash" | "coffee" | "alert" | "check" | "wifi-off" | "refresh" | "chevron" | "share" | "user" | "lock" | "file";

const PATHS: Record<IconName, string> = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-13v5l3 2",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  chart: "M4 20V10m6 10V4m6 16v-7m5 7H3",
  wallet: "M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zm14 7h.01",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  plus: "M12 5v14M5 12h14",
  x: "M6 6l12 12M18 6 6 18",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.3-4.3",
  download: "M12 3v12m0 0 4-4m-4 4-4-4M4 19h16",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  trash: "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3",
  coffee: "M4 8h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zm13 1h1.5a2.5 2.5 0 0 1 0 5H17M7 2v3m4-3v3",
  alert: "M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  check: "M5 12.5 10 17 19 7",
  "wifi-off": "M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M14 10.2A10 10 0 0 1 19 13M2 9.5a15 15 0 0 1 4.2-2.9M10.7 5.1A15 15 0 0 1 22 9.5M12 20h.01",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  chevron: "M9 6l6 6-6 6",
  share: "M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0",
  lock: "M6 11h12v10H6zm2 0V7a4 4 0 0 1 8 0v4",
  file: "M14 3H6v18h12V7zm0 0v4h4M9 13h6M9 17h6",
};

export function Icon({ name, size = 20, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Card({ children, className = "", title, action }: { children: React.ReactNode; className?: string; title?: string; action?: React.ReactNode }) {
  return (
    <section className={`card p-4 ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between mb-3">
          {title && <h2 className="label">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, accent }: { label: string; value: React.ReactNode; sub?: React.ReactNode; accent?: boolean }) {
  return (
    <div className="card-2 p-3 min-w-0">
      <div className="text-[0.7rem] uppercase tracking-wider text-muted font-semibold truncate">{label}</div>
      <div className={`tnum mt-1 text-lg font-bold truncate ${accent ? "text-live" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-muted mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!open || !mounted) return null;
  return createPortal(
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line sm:hidden" />
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-bold">{title}</h3>
          <button className="p-2 -mr-2 text-muted" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        {children}
      </div>
    </>,
    document.body,
  );
}

export function Banner({ tone = "info", icon, children, action }: { tone?: "info" | "warn" | "danger" | "ok"; icon?: IconName; children: React.ReactNode; action?: React.ReactNode }) {
  const color = { info: "var(--info)", warn: "var(--warn)", danger: "var(--danger)", ok: "var(--live)" }[tone];
  return (
    <div
      className="rounded-2xl p-3 flex items-start gap-3 text-sm fade-in"
      style={{ background: `color-mix(in srgb, ${color} 12%, var(--card))`, border: `1px solid color-mix(in srgb, ${color} 40%, transparent)` }}
      role={tone === "danger" || tone === "warn" ? "alert" : "status"}
    >
      {icon && (
        <span style={{ color }} className="mt-0.5 shrink-0">
          <Icon name={icon} size={18} />
        </span>
      )}
      <div className="flex-1 min-w-0">{children}</div>
      {action}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="text-center py-8 px-4">
      <div className="mx-auto mb-3 h-12 w-12 rounded-2xl card-2 flex items-center justify-center text-muted">
        <Icon name="clock" />
      </div>
      <div className="font-semibold">{title}</div>
      {children && <div className="text-sm text-muted mt-1">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  const id = useId();
  const hintId = hint ? id + "-hint" : undefined;
  const child = isValidElement(children)
    ? cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        id: (children.props as { id?: string }).id ?? id,
        "aria-describedby": hintId,
      })
    : children;
  const inputId = isValidElement(children) ? ((children.props as { id?: string }).id ?? id) : undefined;
  return (
    <div className="block">
      <label htmlFor={inputId} className="block text-sm font-semibold mb-1.5">{label}</label>
      {child}
      {hint && <span id={hintId} className="block text-xs text-muted mt-1">{hint}</span>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" className="w-full flex items-center justify-between gap-4 text-left py-1" onClick={() => onChange(!checked)} role="switch" aria-checked={checked}>
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {hint && <span className="block text-xs text-muted mt-0.5">{hint}</span>}
      </span>
      <span className="relative h-7 w-12 shrink-0 rounded-full transition-colors" style={{ background: checked ? "var(--brand)" : "var(--line)" }}>
        <span className="absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all" style={{ left: checked ? "1.375rem" : "0.125rem" }} />
      </span>
    </button>
  );
}

export function Spinner() {
  return <span className="inline-block h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin" aria-label="Loading" />;
}

export function PageTitle({ title, sub, action }: { title: string; sub?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        {sub && <div className="text-sm text-muted mt-0.5">{sub}</div>}
      </div>
      {action}
    </div>
  );
}
