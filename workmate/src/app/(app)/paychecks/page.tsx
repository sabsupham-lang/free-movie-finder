"use client";
import { useMemo, useState } from "react";
import { useWork } from "@/components/WorkData";
import { useSupabase } from "@/components/ConfigProvider";
import { Banner, Card, Empty, Field, Icon, PageTitle, Sheet, Spinner, Stat } from "@/components/ui";
import { PairBars } from "@/components/Charts";
import { useNow } from "@/lib/useNow";
import { useMetrics } from "@/lib/useMetrics";
import { estimateTakeHome, piecesInRange, projectPeriod, totalsForRange, type Totals } from "@/lib/engine";
import { addDays, formatDate, formatRange, payPeriodsBetween, type PayPeriod } from "@/lib/periods";
import { dec, formatHM, formatMoney, isValidMoneyInput, type Dec } from "@/lib/money";
import { friendlyError } from "@/lib/errors";
import { buildPdf, downloadBlob, shiftsToCsv } from "@/lib/reports";
import type { PaycheckRow, PayPeriodRow } from "@/lib/types";

interface Row {
  key: string;
  period: PayPeriod;
  stored: PayPeriodRow | null;
  paycheck: PaycheckRow | null;
  totals: Totals;
  estNet: Dec;
  estDeductions: Dec;
  state: "current" | "awaiting" | "received" | "upcoming";
}

export default function PaychecksPage() {
  const w = useWork();
  const s = w.settings!;
  const now = useNow(w.serverOffsetMs, w.activeShift ? 5000 : 60000);
  const m = useMetrics(w.shifts, s, now, false)!;
  const cur = s.currency;
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, cur);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const rows: Row[] = useMemo(() => {
    const first = m.pieces.length ? m.pieces[0].day : m.today;
    const computed = payPeriodsBetween(first < m.today ? first : m.today, m.today, s);
    const byKey = new Map<string, PayPeriod>(computed.map((p) => [`${p.start}|${p.end}`, p]));
    // Include periods saved under an earlier pay schedule.
    for (const st of w.periods) {
      const k = `${st.start_date}|${st.end_date}`;
      if (!byKey.has(k)) byKey.set(k, { start: st.start_date, end: st.end_date, payDate: st.pay_date ?? addDays(st.end_date, s.pay_date_offset_days) });
    }
    return [...byKey.entries()]
      .map(([key, period]) => {
        const stored = w.periods.find((p) => `${p.start_date}|${p.end_date}` === key) ?? null;
        const paycheck = stored ? w.paychecks.find((c) => c.pay_period_id === stored.id) ?? null : null;
        const totals = totalsForRange(m.pieces, period, m.es);
        const d = estimateTakeHome(totals.gross, s);
        const state: Row["state"] = paycheck?.status === "received" ? "received" : m.today >= period.start && m.today <= period.end ? "current" : m.today > period.end ? "awaiting" : "upcoming";
        return { key, period: stored?.pay_date ? { ...period, payDate: stored.pay_date } : period, stored, paycheck, totals, estNet: d.net, estDeductions: d.total, state };
      })
      .sort((a, b) => b.period.start.localeCompare(a.period.start));
  }, [m, s, w.periods, w.paychecks]);

  const current = rows.find((r) => r.state === "current") ?? null;
  const proj = current ? projectPeriod(m.pieces, current.period, m.today, m.es) : null;
  const projDed = proj ? estimateTakeHome(proj.projectedGross, s) : null;
  const open = rows.find((r) => r.key === openKey) ?? null;
  const history = rows.filter((r) => r.state !== "current" && (r.totals.paidSeconds > 0 || r.paycheck));
  const chart = history
    .slice(0, 8)
    .reverse()
    .map((r) => ({ label: formatDate(r.period.end, "MMM d"), a: r.estNet.toDecimalPlaces(2).toNumber(), b: r.paycheck?.actual_net != null ? Number(r.paycheck.actual_net) : null }));
  const received = history.filter((r) => r.paycheck?.status === "received");
  const totalActual = received.reduce((a, r) => a.add(dec(r.paycheck!.actual_net)), dec(0));
  const totalEst = received.reduce((a, r) => a.add(r.estNet), dec(0));

  return (
    <div className="space-y-4 fade-in">
      <PageTitle title="Paychecks" sub={`${{ weekly: "Weekly", biweekly: "Every two weeks", semimonthly: "Twice a month", custom: `Every ${s.custom_period_days} days` }[s.pay_schedule]} · change in Settings`} />
      {flash && <Banner tone="ok" icon="check" action={<button className="text-muted" onClick={() => setFlash(null)}><Icon name="x" size={16} /></button>}>{flash}</Banner>}

      {current && proj && projDed && (
        <Card title="Current pay period" action={<span className="text-xs text-live font-semibold">in progress</span>}>
          <div className="flex items-baseline justify-between">
            <div className="font-semibold">{formatRange(current.period)}</div>
            <div className="text-xs text-muted">Expected pay date {formatDate(current.period.payDate, "MMM d")}</div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <Stat label="Hours so far" value={formatHM(current.totals.paidSeconds)} />
            <Stat label="Gross so far" value={money(current.totals.gross)} />
            <Stat label="Est. deductions" value={s.tax_estimate_enabled ? money(current.estDeductions) : "Not set"} />
            <Stat label="Est. net so far" value={money(current.estNet)} />
          </div>
          <div className="card-2 p-3 mt-2.5">
            <div className="flex justify-between items-center">
              <div>
                <div className="text-sm font-semibold">Projected paycheck</div>
                <div className="text-xs text-muted">Estimate: your pace so far × {proj.remainingDays} remaining day{proj.remainingDays === 1 ? "" : "s"}</div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-extrabold tnum">{money(projDed.net)}</div>
                <div className="text-xs text-muted tnum">gross {money(proj.projectedGross)}</div>
              </div>
            </div>
          </div>
          {current.totals.overtimeSeconds > 0 && <div className="text-xs text-muted mt-2">Includes {formatHM(current.totals.overtimeSeconds)} of overtime.</div>}
        </Card>
      )}

      {chart.length > 0 && (
        <Card title="Estimated vs actual (net)">
          <PairBars data={chart} fmt={(v) => formatMoney(v, cur)} labels={["Estimated", "Actual"]} />
          <div className="flex gap-4 text-xs text-muted mt-1">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: "var(--faint)" }} /> Estimated from shifts</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-live" /> Actually received</span>
          </div>
          {received.length > 0 && (
            <div className="text-xs mt-2 tnum">
              Across {received.length} received paycheck{received.length === 1 ? "" : "s"}: actual {money(totalActual)} vs estimated {money(totalEst)} ({totalActual.sub(totalEst).gte(0) ? "+" : ""}{money(totalActual.sub(totalEst))}).
            </div>
          )}
        </Card>
      )}

      <Card title="Pay periods">
        {history.length === 0 ? (
          <Empty title="No completed pay periods yet">Finished periods appear here so you can record the paycheck you actually received.</Empty>
        ) : (
          <div className="divide-y divide-line -mx-1">
            {history.map((r) => (
              <button key={r.key} className="w-full text-left px-1 py-3 flex items-center gap-3" onClick={() => setOpenKey(r.key)}>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold">{formatRange(r.period)}</div>
                  <div className="text-xs text-muted tnum">
                    {formatHM(r.totals.paidSeconds)} · gross {money(r.totals.gross)} · est. net {money(r.estNet)}
                  </div>
                </div>
                <div className="text-right">
                  {r.paycheck?.status === "received" ? (
                    <>
                      <div className="font-bold tnum">{money(r.paycheck.actual_net!)}</div>
                      <div className="text-[0.68rem] font-semibold text-live">RECEIVED</div>
                    </>
                  ) : (
                    <>
                      <div className="font-bold tnum text-muted">{money(r.estNet)}</div>
                      <div className="text-[0.68rem] font-semibold text-warn">{m.today >= r.period.payDate ? "MARK RECEIVED" : `DUE ${formatDate(r.period.payDate, "MMM d").toUpperCase()}`}</div>
                    </>
                  )}
                </div>
                <Icon name="chevron" size={16} className="text-faint" />
              </button>
            ))}
          </div>
        )}
      </Card>
      <p className="text-[0.7rem] text-faint text-center px-6">Estimated amounts come from your recorded shifts and your own deduction settings. Actual amounts are what you enter from your pay stub.</p>

      <Sheet open={!!open} onClose={() => setOpenKey(null)} title={open ? formatRange(open.period) : ""}>
        {open && <PaycheckForm row={open} onDone={(msg) => { setOpenKey(null); setFlash(msg); }} />}
      </Sheet>
    </div>
  );
}

function PaycheckForm({ row, onDone }: { row: Row; onDone: (m: string) => void }) {
  const sb = useSupabase();
  const w = useWork();
  const s = w.settings!;
  const now = useNow(w.serverOffsetMs, 60000);
  const m = useMetrics(w.shifts, s, now, false)!;
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, s.currency);
  const pc = row.paycheck;
  const [net, setNet] = useState(pc?.actual_net ?? "");
  const [gross, setGross] = useState(pc?.actual_gross ?? "");
  const [date, setDate] = useState(pc?.received_on ?? row.period.payDate);
  const [notes, setNotes] = useState(pc?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function ensurePeriod(): Promise<string> {
    if (row.stored) return row.stored.id;
    const { data, error } = await sb
      .from("pay_periods")
      .upsert({ user_id: w.userId, start_date: row.period.start, end_date: row.period.end, pay_date: row.period.payDate }, { onConflict: "user_id,start_date,end_date" })
      .select("id")
      .single();
    if (error) throw error;
    return (data as { id: string }).id;
  }

  async function save(markReceived: boolean) {
    setErr(null);
    if (markReceived && !isValidMoneyInput(String(net), 2)) return setErr("Enter the net (take-home) amount you received, e.g. 812.45");
    if (gross && !isValidMoneyInput(String(gross), 2)) return setErr("Gross amount should look like 1043.20");
    setBusy(true);
    try {
      const periodId = await ensurePeriod();
      const payload = {
        user_id: w.userId,
        pay_period_id: periodId,
        status: markReceived ? "received" : "expected",
        actual_net: net ? String(net) : null,
        actual_gross: gross ? String(gross) : null,
        received_on: markReceived ? date : null,
        notes: notes || null,
        estimated_gross_snapshot: row.totals.gross.toDecimalPlaces(2).toFixed(2),
        estimated_net_snapshot: row.estNet.toDecimalPlaces(2).toFixed(2),
      };
      const res = pc ? await sb.from("paychecks").update(payload).eq("id", pc.id) : await sb.from("paychecks").insert(payload);
      if (res.error) throw res.error;
      await w.reload();
      onDone(markReceived ? "Paycheck recorded as received." : "Paycheck updated.");
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function report(kind: "pdf" | "csv") {
    const ids = new Set(piecesInRange(m.pieces, row.period).map((p) => p.shiftId));
    const shifts = w.shifts.filter((x) => ids.has(x.id));
    if (kind === "csv") return downloadBlob(shiftsToCsv(shifts, s.time_zone, now), `workmate-pay-period-${row.period.start}.csv`, "text/csv;charset=utf-8");
    const d = estimateTakeHome(row.totals.gross, s);
    const blob = await buildPdf({ title: "Pay period report", name: w.profile?.display_name ?? "", range: row.period, tz: s.time_zone, currency: s.currency, totals: row.totals, shifts, deductions: s.tax_estimate_enabled ? { total: money(d.total), net: money(d.net) } : null, nowMs: now });
    downloadBlob(blob, `workmate-pay-period-${row.period.start}.pdf`, "application/pdf");
  }

  const diff = pc?.actual_net != null ? dec(pc.actual_net).sub(row.estNet) : null;

  return (
    <div className="space-y-3.5">
      <div className="card-2 p-3 text-sm space-y-1 tnum">
        <div className="flex justify-between"><span className="text-muted">Hours</span><span>{formatHM(row.totals.paidSeconds)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Gross from shifts</span><span>{money(row.totals.gross)}</span></div>
        {row.totals.overtimeSeconds > 0 && <div className="flex justify-between"><span className="text-muted">incl. overtime premium</span><span>{money(row.totals.overtimePremium)}</span></div>}
        <div className="flex justify-between"><span className="text-muted">Est. deductions</span><span>{s.tax_estimate_enabled ? money(row.estDeductions) : "—"}</span></div>
        <div className="flex justify-between font-semibold"><span>Est. net</span><span>{money(row.estNet)}</span></div>
        <div className="flex justify-between"><span className="text-muted">Expected pay date</span><span>{formatDate(row.period.payDate, "EEE, MMM d")}</span></div>
        {diff && <div className="flex justify-between"><span className="text-muted">Actual vs estimate</span><span className={diff.gte(0) ? "text-live" : "text-danger"}>{diff.gte(0) ? "+" : ""}{money(diff)}</span></div>}
      </div>
      <Field label="Net amount received (take-home)">
        <input inputMode="decimal" className="input tnum" placeholder="0.00" value={net} onChange={(e) => setNet(e.target.value)} />
      </Field>
      <Field label="Gross on pay stub (optional)">
        <input inputMode="decimal" className="input tnum" placeholder="0.00" value={gross} onChange={(e) => setGross(e.target.value)} />
      </Field>
      <Field label="Date received">
        <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Notes">
        <input className="input" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {err && <Banner tone="danger" icon="alert">{err}</Banner>}
      <button className="btn btn-primary w-full" disabled={busy} onClick={() => save(true)}>
        {busy ? <Spinner /> : pc?.status === "received" ? "Save" : "Mark as received"}
      </button>
      {pc?.status === "received" && (
        <button className="btn btn-ghost w-full" disabled={busy} onClick={() => save(false)}>
          Mark as not received
        </button>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn btn-ghost" onClick={() => report("csv")}><Icon name="download" size={18} /> CSV</button>
        <button className="btn btn-ghost" onClick={() => report("pdf")}><Icon name="file" size={18} /> PDF report</button>
      </div>
    </div>
  );
}
