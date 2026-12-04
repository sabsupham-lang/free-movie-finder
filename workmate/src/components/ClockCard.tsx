"use client";
import { useState } from "react";
import { useWork } from "./WorkData";
import { useNow } from "@/lib/useNow";
import { shiftBasePay, shiftPaidSeconds, shiftUnpaidBreakSeconds } from "@/lib/engine";
import { formatDuration, formatMoney, formatHM, dec } from "@/lib/money";
import { formatTime } from "@/lib/periods";
import { Banner, Icon, Spinner } from "./ui";
import { DateTime } from "luxon";

export function ClockCard({ compact = false }: { compact?: boolean }) {
  const w = useWork();
  const now = useNow(w.serverOffsetMs, 1000);
  const [msg, setMsg] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [note, setNote] = useState("");
  const s = w.settings!;
  const active = w.activeShift;
  const openBreak = active?.breaks?.find((b) => !b.ended_at) ?? null;
  const currency = s.currency;

  const elapsed = active ? Math.max(0, (now - new Date(active.started_at).getTime()) / 1000) : 0;
  const paid = active ? shiftPaidSeconds(active, now) : 0;
  const earnings = active ? shiftBasePay(active, now) : dec(0);
  const unpaidBreak = active ? shiftUnpaidBreakSeconds(active, now) : 0;
  const longShift = active && elapsed / 3600 >= Number(s.long_shift_alert_hours);

  async function act(action: "clock_in" | "clock_out" | "start_break" | "end_break") {
    setMsg(null);
    const r = await w.punch(action, action === "clock_in" ? note.trim() || undefined : undefined);
    if (r.ok) {
      setNote("");
      const label = { clock_in: "Clocked in", clock_out: "Clocked out", start_break: "Break started", end_break: "Break ended" }[action];
      setMsg({ tone: "ok", text: `${label} — saved on the server.` });
      if (navigator.vibrate) navigator.vibrate(15);
    } else if (r.message) setMsg({ tone: "danger", text: r.message });
  }

  const disabled = w.busy || !!w.pending;

  return (
    <section className="card p-5 relative overflow-hidden">
      {active && <div className="pointer-events-none absolute -top-24 -right-24 h-56 w-56 rounded-full" style={{ background: "radial-gradient(circle, var(--live-glow), transparent 70%)" }} />}
      <div className="flex items-center gap-2">
        {active ? (
          <>
            <span className="live-dot" />
            <span className="text-sm font-bold text-live">{openBreak ? (openBreak.is_paid ? "On paid break" : "On unpaid break") : "Clocked in"}</span>
          </>
        ) : (
          <>
            <span className="h-2.5 w-2.5 rounded-full bg-faint" />
            <span className="text-sm font-bold text-muted">Clocked out</span>
          </>
        )}
        {active && (
          <span className="ml-auto text-xs text-muted tnum">
            since {formatTime(active.started_at, s.time_zone)}
            {DateTime.fromISO(active.started_at, { zone: s.time_zone }).toISODate() !== DateTime.fromMillis(now, { zone: s.time_zone }).toISODate() &&
              " " + DateTime.fromISO(active.started_at, { zone: s.time_zone }).toFormat("(MMM d)")}
          </span>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 items-end">
        <div>
          <div className="label">Shift time</div>
          <div className={`tnum font-extrabold tracking-tight ${compact ? "text-3xl" : "text-4xl"} mt-1`}>{formatDuration(elapsed)}</div>
          {unpaidBreak > 0 && <div className="text-xs text-muted mt-1 tnum">Paid {formatHM(paid)} · unpaid break {formatHM(unpaidBreak)}</div>}
        </div>
        <div className="text-right">
          <div className="label">Earned this shift</div>
          <div className={`tnum font-extrabold tracking-tight ${compact ? "text-3xl" : "text-4xl"} mt-1 ${active ? "text-live" : ""}`}>{formatMoney(earnings, currency)}</div>
          <div className="text-xs text-muted mt-1 tnum">
            at {formatMoney(active ? active.hourly_rate : s.hourly_rate, currency)}/hr{!active && " (current rate)"}
          </div>
        </div>
      </div>

      {longShift && (
        <div className="mt-4">
          <Banner tone="warn" icon="alert">
            This shift has been running {formatHM(elapsed)}. Forgot to clock out? Clock out now and correct the end time in History.
          </Banner>
        </div>
      )}

      {!active && !compact && (
        <input className="input mt-4 !py-2.5 text-sm" placeholder="Optional note for this shift" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      )}

      <div className="mt-4 space-y-2.5 no-print">
        {!active ? (
          <button className="clock-btn in" disabled={disabled} onClick={() => act("clock_in")}>
            {w.busy ? <Spinner /> : "Clock In"}
          </button>
        ) : (
          <>
            <button className="clock-btn out" disabled={disabled} onClick={() => act("clock_out")}>
              {w.busy ? <Spinner /> : "Clock Out"}
            </button>
            {s.unpaid_breaks && (
              <button className="btn btn-ghost w-full" disabled={disabled} onClick={() => act(openBreak ? "end_break" : "start_break")}>
                <Icon name="coffee" size={18} /> {openBreak ? "End break" : "Start unpaid break"}
              </button>
            )}
          </>
        )}
      </div>

      {msg && (
        <div className="mt-3">
          <Banner tone={msg.tone} icon={msg.tone === "ok" ? "check" : "alert"}>
            {msg.text}
          </Banner>
        </div>
      )}
      {!w.online && <p className="text-xs text-warn mt-3">Offline: punches can&apos;t be confirmed until you reconnect.</p>}
    </section>
  );
}
