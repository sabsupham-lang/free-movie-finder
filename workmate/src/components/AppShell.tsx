"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useWork } from "./WorkData";
import { Banner, Icon, Spinner } from "./ui";
import { LogoMark } from "./LogoMark";
import { DateTime } from "luxon";

const NAV = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/clock", label: "Clock", icon: "clock" },
  { href: "/history", label: "History", icon: "list" },
  { href: "/analytics", label: "Analytics", icon: "chart" },
  { href: "/paychecks", label: "Pay", icon: "wallet" },
  { href: "/settings", label: "Settings", icon: "gear" },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const w = useWork();
  return (
    <div className="min-h-dvh">
      <header className="safe-top sticky top-0 z-30 no-print" style={{ background: "color-mix(in srgb, var(--bg) 85%, transparent)", backdropFilter: "blur(12px)" }}>
        <div className="mx-auto max-w-3xl px-4 pb-2 flex items-center gap-2.5">
          <LogoMark size={26} />
          <span className="font-extrabold tracking-[0.14em] text-[0.95rem]">WORKMATE</span>
          <div className="ml-auto">
            <SyncBadge />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-2 safe-bottom">
        <StatusBanners />
        {w.status === "loading" ? (
          <div className="py-24 flex flex-col items-center gap-3 text-muted">
            <Spinner />
            <span className="text-sm">Loading your records…</span>
          </div>
        ) : w.status === "error" ? (
          <div className="py-10">
            <Banner tone="danger" icon="alert" action={<button className="btn btn-ghost !py-1.5 !px-3" onClick={() => w.reload()}>Retry</button>}>
              Couldn&apos;t load your records. {w.error}
            </Banner>
          </div>
        ) : (
          children
        )}
      </main>
      <nav className="fixed bottom-0 inset-x-0 z-40 no-print border-t border-line" style={{ background: "color-mix(in srgb, var(--bg-elev) 92%, transparent)", backdropFilter: "blur(14px)", paddingBottom: "env(safe-area-inset-bottom)" }}>
        <ul className="mx-auto max-w-3xl grid grid-cols-6">
          {NAV.map((n) => {
            const on = n.href === "/" ? path === "/" : path.startsWith(n.href);
            return (
              <li key={n.href}>
                <Link href={n.href} className="flex flex-col items-center gap-1 py-2.5 text-[0.66rem] font-semibold transition-colors" style={{ color: on ? "var(--live)" : "var(--muted)" }} aria-current={on ? "page" : undefined}>
                  <Icon name={n.icon} size={22} />
                  {n.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

function SyncBadge() {
  const w = useWork();
  if (!w.online || w.syncFailed)
    return (
      <button onClick={() => w.reload()} className="flex items-center gap-1.5 text-xs font-semibold text-warn">
        <Icon name="wifi-off" size={14} /> Not synced
      </button>
    );
  if (!w.lastSyncedAt) return null;
  return (
    <button onClick={() => w.reload()} className="flex items-center gap-1.5 text-xs text-muted" title="Tap to refresh">
      <span className="h-1.5 w-1.5 rounded-full bg-live" /> Synced {DateTime.fromMillis(w.lastSyncedAt).toFormat("h:mm a")}
    </button>
  );
}

function StatusBanners() {
  const w = useWork();
  const items: React.ReactNode[] = [];
  if (!w.online || w.syncFailed) {
    items.push(
      <Banner key="off" tone="warn" icon="wifi-off">
        {w.online ? "Can't reach the server." : "You're offline."} Figures below are from your last sync
        {w.lastSyncedAt ? ` at ${DateTime.fromMillis(w.lastSyncedAt).toFormat("h:mm a")}` : ""} and are not confirmed.
      </Banner>,
    );
  }
  if (w.pending) {
    const label = { clock_in: "Clock in", clock_out: "Clock out", start_break: "Break start", end_break: "Break end" }[w.pending.action];
    items.push(
      <Banner
        key="pending"
        tone="danger"
        icon="alert"
        action={
          <div className="flex flex-col gap-1.5">
            <button className="btn btn-primary !py-1.5 !px-3 text-sm" disabled={w.busy} onClick={() => w.retryPending()}>
              {w.busy ? <Spinner /> : "Retry"}
            </button>
            <button className="text-xs text-muted" onClick={() => confirm("Discard this unconfirmed punch? It was never saved.") && w.discardPending()}>
              Discard
            </button>
          </div>
        }
      >
        <div className="font-semibold">{label} NOT saved yet</div>
        <div className="text-xs mt-0.5 opacity-90">
          Tapped at {DateTime.fromMillis(w.pending.tappedAt).toFormat("h:mm:ss a")}. The server never confirmed it. Retrying is safe (it can&apos;t double-punch). The saved time will be when the server receives it — edit the shift afterwards if needed.
        </div>
      </Banner>,
    );
  }
  if (!items.length) return null;
  return <div className="space-y-2 mb-3 no-print">{items}</div>;
}
