"use client";
import { useEffect, useMemo, useState } from "react";
import { DateTime } from "luxon";
import { useWork } from "@/components/WorkData";
import { useSupabase } from "@/components/ConfigProvider";
import { ShiftEditor } from "@/components/ShiftEditor";
import { Banner, Empty, Field, Icon, PageTitle, Sheet, Spinner } from "@/components/ui";
import { useNow } from "@/lib/useNow";
import { shiftBasePay, shiftPaidSeconds, shiftUnpaidBreakSeconds } from "@/lib/engine";
import { formatDuration, formatHM, formatMoney, dec, formatHours } from "@/lib/money";
import { formatTime } from "@/lib/periods";
import { friendlyError } from "@/lib/errors";
import type { AuditEntry, Shift } from "@/lib/types";

export default function HistoryPage() {
  const w = useWork();
  const s = w.settings!;
  const tz = s.time_zone;
  const now = useNow(w.serverOffsetMs, w.activeShift ? 1000 : 60000);
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "edit" | "add" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return w.shifts.filter((sh) => {
      const d = DateTime.fromISO(sh.started_at, { zone: tz });
      const day = d.toISODate()!;
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (!needle) return true;
      const hay = [sh.notes ?? "", d.toFormat("cccc LLLL d yyyy"), d.toFormat("M/d/yyyy"), String(sh.hourly_rate), sh.source].join(" ").toLowerCase();
      return hay.includes(needle);
    });
  }, [w.shifts, q, from, to, tz]);

  const groups = useMemo(() => {
    const map = new Map<string, Shift[]>();
    for (const sh of filtered) {
      const k = DateTime.fromISO(sh.started_at, { zone: tz }).toISODate()!;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(sh);
    }
    return [...map.entries()];
  }, [filtered, tz]);

  const open = openId ? w.shifts.find((x) => x.id === openId) ?? null : null;
  const totalSeconds = filtered.reduce((a, sh) => a + shiftPaidSeconds(sh, now), 0);
  const totalPay = filtered.reduce((a, sh) => a.add(shiftBasePay(sh, now)), dec(0));
  const filteredActive = !!(q || from || to);

  return (
    <div className="fade-in">
      <PageTitle
        title="Shift history"
        sub={`${filtered.length} shift${filtered.length === 1 ? "" : "s"}${filteredActive ? " match" : ""}`}
        action={
          <button className="btn btn-primary !py-2 !px-3" onClick={() => setMode("add")}>
            <Icon name="plus" size={18} /> Add
          </button>
        }
      />
      <div className="space-y-2.5 mb-4">
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">
            <Icon name="search" size={18} />
          </span>
          <input className="input !pl-10" placeholder="Search notes, dates, rates…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input type="date" className="input !text-sm" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <input type="date" className="input !text-sm" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </div>
        {filteredActive && (
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted tnum">
              {formatHM(totalSeconds)} · {formatMoney(totalPay, s.currency)} base pay
            </span>
            <button className="text-live font-semibold" onClick={() => { setQ(""); setFrom(""); setTo(""); }}>
              Clear
            </button>
          </div>
        )}
      </div>

      {flash && (
        <div className="mb-3">
          <Banner tone="ok" icon="check" action={<button className="text-muted" onClick={() => setFlash(null)}><Icon name="x" size={16} /></button>}>{flash}</Banner>
        </div>
      )}

      {groups.length === 0 ? (
        <div className="card">
          <Empty title={w.shifts.length ? "No shifts match" : "No shifts yet"} action={!w.shifts.length && <button className="btn btn-ghost" onClick={() => setMode("add")}>Add a past shift</button>}>
            {w.shifts.length ? "Try a different search or date range." : "Clock in from Home, or add a shift you worked earlier."}
          </Empty>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map(([day, list]) => (
            <section key={day}>
              <div className="label mb-1.5 px-1">{DateTime.fromISO(day).toFormat("cccc, LLL d, yyyy")}</div>
              <div className="card divide-y divide-line overflow-hidden">
                {list.map((sh) => (
                  <ShiftRow key={sh.id} sh={sh} now={now} onOpen={() => { setOpenId(sh.id); setMode("view"); }} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <Sheet open={mode === "add"} onClose={() => setMode(null)} title="Add a missing shift">
        <ShiftEditor onDone={(m) => { setMode(null); setFlash(m); }} />
      </Sheet>
      <Sheet open={!!open && mode === "edit"} onClose={() => setMode("view")} title="Edit shift">
        {open && <ShiftEditor shift={open} onDone={(m) => { setMode("view"); setFlash(m); }} />}
      </Sheet>
      <Sheet open={!!open && mode === "view"} onClose={() => { setMode(null); setOpenId(null); }} title="Shift details">
        {open && <ShiftDetail sh={open} now={now} onEdit={() => setMode("edit")} onDeleted={(m) => { setMode(null); setOpenId(null); setFlash(m); }} />}
      </Sheet>
    </div>
  );
}

function ShiftRow({ sh, now, onOpen }: { sh: Shift; now: number; onOpen: () => void }) {
  const w = useWork();
  const s = w.settings!;
  const paid = shiftPaidSeconds(sh, now);
  const brk = shiftUnpaidBreakSeconds(sh, now);
  const active = !sh.ended_at;
  return (
    <button className="w-full text-left p-3.5 flex items-center gap-3 active:bg-card2" onClick={onOpen}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 text-sm font-semibold tnum">
          {formatTime(sh.started_at, s.time_zone)} – {sh.ended_at ? formatTime(sh.ended_at, s.time_zone) : <span className="text-live">now</span>}
          {active && <span className="live-dot" />}
          {sh.is_edited && <span className="chip !py-0 !px-1.5 !text-[0.62rem]">Edited</span>}
          {sh.source === "manual" && <span className="chip !py-0 !px-1.5 !text-[0.62rem]">Manual</span>}
        </div>
        <div className="text-xs text-muted mt-0.5 tnum truncate">
          {formatHM(paid)} paid{brk > 0 ? ` · ${formatHM(brk)} break` : ""} · {formatMoney(sh.hourly_rate, sh.currency)}/hr{sh.notes ? ` · ${sh.notes}` : ""}
        </div>
      </div>
      <div className={`text-right font-bold tnum ${active ? "text-live" : ""}`}>{formatMoney(shiftBasePay(sh, now), sh.currency)}</div>
      <Icon name="chevron" size={16} className="text-faint" />
    </button>
  );
}

function ShiftDetail({ sh, now, onEdit, onDeleted }: { sh: Shift; now: number; onEdit: () => void; onDeleted: (m: string) => void }) {
  const sb = useSupabase();
  const w = useWork();
  const s = w.settings!;
  const tz = s.time_zone;
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    sb.from("audit_log")
      .select("*")
      .eq("entity_id", sh.id)
      .order("created_at", { ascending: false })
      .then(({ data }) => alive && setAudit((data ?? []) as AuditEntry[]));
    return () => {
      alive = false;
    };
  }, [sb, sh.id, sh.version]);

  const total = ((sh.ended_at ? new Date(sh.ended_at).getTime() : now) - new Date(sh.started_at).getTime()) / 1000;
  const paid = shiftPaidSeconds(sh, now);
  const unpaid = shiftUnpaidBreakSeconds(sh, now);
  const pay = shiftBasePay(sh, now);

  async function del() {
    setBusy(true);
    setErr(null);
    const { error } = await sb.rpc("delete_shift", { p_shift_id: sh.id, p_expected_version: sh.version, p_reason: reason.trim() || null });
    setBusy(false);
    if (error) {
      setErr(friendlyError(error));
      if (error.message.includes("STALE_VERSION")) await w.reload();
      return;
    }
    await w.reload();
    onDeleted("Shift deleted. A full copy is kept in your audit log.");
  }

  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <span className="text-muted">{k}</span>
      <span className="text-right tnum font-medium">{v}</span>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card-2 px-3 divide-y divide-line">
        {row("Date", DateTime.fromISO(sh.started_at, { zone: tz }).toFormat("cccc, LLL d, yyyy"))}
        {row("Clock in", DateTime.fromISO(sh.started_at, { zone: tz }).toFormat("h:mm:ss a"))}
        {row("Clock out", sh.ended_at ? DateTime.fromISO(sh.ended_at, { zone: tz }).toFormat("h:mm:ss a (LLL d)") : <span className="text-live">In progress</span>)}
        {row("Total duration", formatDuration(total))}
        {row("Unpaid breaks", formatDuration(unpaid))}
        {row("Paid time", `${formatDuration(paid)} (${formatHours(paid, 4)} h)`)}
        {row("Hourly rate", `${formatMoney(sh.hourly_rate, sh.currency)} (${sh.currency})`)}
        {row("Gross earnings", <b>{formatMoney(pay, sh.currency)}</b>)}
        {row("Source", sh.source === "clock" ? "Time clock" : "Added manually")}
        {row("Status", sh.is_edited ? `Edited · version ${sh.version}` : "Original record")}
      </div>
      <div className="text-xs text-muted tnum card-2 p-3">
        <b>How this was calculated:</b> {formatHours(paid, 4)} paid hours × {formatMoney(sh.hourly_rate, sh.currency)}/hr = {pay.toDecimalPlaces(4).toString()} → {formatMoney(pay, sh.currency)}.
        {s.overtime_enabled && " Overtime premiums (if any) are applied to daily/weekly totals, not to individual shifts."}
      </div>
      {sh.breaks.length > 0 && (
        <div>
          <div className="label mb-1.5">Breaks</div>
          <div className="card-2 px-3 divide-y divide-line">
            {sh.breaks.map((b) => (
              <div key={b.id} className="py-2 text-sm flex justify-between tnum">
                <span>
                  {formatTime(b.started_at, tz)} – {b.ended_at ? formatTime(b.ended_at, tz) : "now"}
                </span>
                <span className="text-muted">{b.is_paid ? "Paid" : "Unpaid"}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {sh.notes && (
        <div>
          <div className="label mb-1.5">Notes</div>
          <div className="card-2 p-3 text-sm whitespace-pre-wrap">{sh.notes}</div>
        </div>
      )}

      <div>
        <div className="label mb-1.5">Change history</div>
        {!audit ? (
          <Spinner />
        ) : audit.length === 0 ? (
          <div className="text-xs text-muted">No changes recorded.</div>
        ) : (
          <div className="space-y-1.5">
            {audit.map((a) => (
              <details key={a.id} className="card-2 p-2.5 text-xs">
                <summary className="cursor-pointer flex justify-between gap-2">
                  <span className="font-semibold capitalize">{a.action.replace("_", " ")}</span>
                  <span className="text-muted">{DateTime.fromISO(a.created_at, { zone: tz }).toFormat("LLL d, h:mm a")}</span>
                </summary>
                {a.reason && <div className="mt-1">Reason: {a.reason}</div>}
                {a.old_values && <AuditDiff before={a.old_values} after={a.new_values} tz={tz} />}
              </details>
            ))}
          </div>
        )}
      </div>

      {err && <Banner tone="danger" icon="alert">{err}</Banner>}
      {!confirming ? (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-ghost" onClick={onEdit}>
            <Icon name="edit" size={18} /> Edit
          </button>
          <button className="btn btn-ghost !text-danger" onClick={() => setConfirming(true)}>
            <Icon name="trash" size={18} /> Delete
          </button>
        </div>
      ) : (
        <div className="space-y-2 card-2 p-3">
          <div className="text-sm font-semibold">Delete this shift?</div>
          <div className="text-xs text-muted">It will be removed from your totals. A full copy stays in your audit log.</div>
          <Field label="Reason (optional)">
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn btn-ghost" onClick={() => setConfirming(false)}>Cancel</button>
            <button className="btn btn-danger" disabled={busy} onClick={del}>{busy ? <Spinner /> : "Delete"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function AuditDiff({ before, after, tz }: { before: Record<string, unknown>; after: Record<string, unknown> | null; tz: string }) {
  const keys = ["started_at", "ended_at", "hourly_rate", "paid_seconds", "gross_earnings", "notes"];
  const fmt = (k: string, v: unknown) => {
    if (v === null || v === undefined) return "—";
    if (k.endsWith("_at")) return DateTime.fromISO(String(v), { zone: tz }).toFormat("LLL d h:mm:ss a");
    if (k === "paid_seconds") return formatHM(Number(v));
    if (k === "gross_earnings" || k === "hourly_rate") return dec(v as string).toDecimalPlaces(4).toString();
    return String(v);
  };
  const changed = keys.filter((k) => !after || JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  if (!changed.length) return null;
  return (
    <div className="mt-1.5 space-y-0.5 tnum">
      {changed.map((k) => (
        <div key={k}>
          <span className="text-muted">{k.replace(/_/g, " ")}:</span> {fmt(k, before[k])}
          {after && <> → {fmt(k, after[k])}</>}
        </div>
      ))}
    </div>
  );
}
