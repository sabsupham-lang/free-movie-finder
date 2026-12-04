"use client";
import { useMemo, useState } from "react";
import { useWork } from "@/components/WorkData";
import { Banner, Card, Empty, Icon, PageTitle, Spinner, Stat } from "@/components/ui";
import { BarsChart, TrendChart } from "@/components/Charts";
import { useNow } from "@/lib/useNow";
import { useMetrics } from "@/lib/useMetrics";
import { series, totalsForRange, piecesInRange, estimateTakeHome } from "@/lib/engine";
import { addDays, diffDays, formatDate, formatRange, monthRange, payPeriodFor, weekRange, type DateRange } from "@/lib/periods";
import { formatHM, formatHours, formatMoney } from "@/lib/money";
import { buildPdf, downloadBlob, shiftsToCsv } from "@/lib/reports";

type Preset = "today" | "week" | "lastweek" | "month" | "lastmonth" | "period" | "all" | "custom";
const PRESETS: [Preset, string][] = [
  ["today", "Today"],
  ["week", "This week"],
  ["lastweek", "Last week"],
  ["month", "This month"],
  ["lastmonth", "Last month"],
  ["period", "Pay period"],
  ["all", "All time"],
  ["custom", "Custom"],
];

export default function AnalyticsPage() {
  const w = useWork();
  const s = w.settings!;
  const now = useNow(w.serverOffsetMs, w.activeShift ? 5000 : 60000);
  const m = useMetrics(w.shifts, s, now, false)!;
  const cur = s.currency;
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, cur);
  const [preset, setPreset] = useState<Preset>("month");
  const [cFrom, setCFrom] = useState(addDays(m.today, -29));
  const [cTo, setCTo] = useState(m.today);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const firstDay = m.pieces.length ? m.pieces[0].day : m.today;
  const range: DateRange = useMemo(() => {
    switch (preset) {
      case "today":
        return { start: m.today, end: m.today };
      case "week":
        return m.week;
      case "lastweek":
        return m.lastWeek;
      case "month":
        return monthRange(m.today);
      case "lastmonth":
        return monthRange(addDays(monthRange(m.today).start, -1));
      case "period":
        return payPeriodFor(m.today, s);
      case "all":
        return { start: firstDay < m.today ? firstDay : m.today, end: m.today };
      case "custom":
        return cFrom <= cTo ? { start: cFrom, end: cTo } : { start: cTo, end: cFrom };
    }
  }, [preset, m, s, firstDay, cFrom, cTo]);

  const t = totalsForRange(m.pieces, range, m.es);
  const days = diffDays(range.start, range.end) + 1;
  const daily = series(m.pieces, range, "day", m.es);
  const weekly = series(m.pieces, { start: weekRange(range.start, s.week_start).start, end: range.end }, "week", m.es);
  const monthly = series(m.pieces, { start: monthRange(range.start).start, end: range.end }, "month", m.es);
  const byDay = days <= 62;
  let cumulative = 0;
  const trend = (byDay ? daily : weekly).map((d) => {
    cumulative += d.totals.gross.toNumber();
    return { label: formatDate(d.key, byDay ? "MMM d" : "MMM d"), sub: byDay ? formatDate(d.key) : `Week of ${formatDate(d.key, "MMM d")}`, value: Math.round(cumulative * 100) / 100 };
  });
  const rangeShiftIds = new Set(piecesInRange(m.pieces, range).map((p) => p.shiftId));
  const rangeShifts = w.shifts.filter((sh) => rangeShiftIds.has(sh.id));
  const daysWorked = daily.filter((d) => d.totals.paidSeconds > 0).length;
  const lifetimeAvgHour = m.lifetime.paidSeconds ? m.lifetime.gross.div(m.lifetime.paidSeconds).mul(3600) : null;
  const ded = estimateTakeHome(t.gross, s, preset === "period");

  async function exportCsv() {
    setExportErr(null);
    downloadBlob(shiftsToCsv(rangeShifts, s.time_zone, now), `workmate-shifts-${range.start}-to-${range.end}.csv`, "text/csv;charset=utf-8");
  }
  async function exportPdf() {
    setExportErr(null);
    setExporting("pdf");
    try {
      const blob = await buildPdf({
        title: `${PRESETS.find((p) => p[0] === preset)?.[1]} report`,
        name: w.profile?.display_name ?? "",
        range,
        tz: s.time_zone,
        currency: cur,
        totals: t,
        shifts: rangeShifts,
        deductions: s.tax_estimate_enabled ? { total: money(ded.total), net: money(ded.net) } : null,
        nowMs: now,
        overtimeNote: s.overtime_enabled ? `Overtime: ${s.ot_daily_threshold_hours ? `over ${s.ot_daily_threshold_hours} h/day` : ""}${s.ot_daily_threshold_hours && s.ot_weekly_threshold_hours ? ", " : ""}${s.ot_weekly_threshold_hours ? `over ${s.ot_weekly_threshold_hours} h/week` : ""} at ${s.ot_multiplier}×.` : null,
      });
      downloadBlob(blob, `workmate-report-${range.start}-to-${range.end}.pdf`, "application/pdf");
    } catch (e) {
      setExportErr("Could not build the PDF: " + (e as Error).message);
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="space-y-4 fade-in">
      <PageTitle title="Analytics" sub={formatRange(range)} />
      <div className="-mx-4 px-4 flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {PRESETS.map(([k, label]) => (
          <button key={k} className="chip" data-on={preset === k} onClick={() => setPreset(k)}>
            {label}
          </button>
        ))}
      </div>
      {preset === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <input type="date" className="input !text-sm" value={cFrom} max={m.today} onChange={(e) => setCFrom(e.target.value)} aria-label="Custom range start" />
          <input type="date" className="input !text-sm" value={cTo} max={m.today} onChange={(e) => setCTo(e.target.value)} aria-label="Custom range end" />
        </div>
      )}

      {w.shifts.length === 0 ? (
        <div className="card">
          <Empty title="No data yet">Analytics are built only from your real shifts. Clock in or add a shift to get started.</Empty>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <Stat label="Gross earnings" value={money(t.gross)} />
            <Stat label="Paid hours" value={formatHM(t.paidSeconds)} sub={`${formatHours(t.paidSeconds)} h`} />
            <Stat label="Shifts" value={t.shiftCount} sub={`${daysWorked} day${daysWorked === 1 ? "" : "s"} worked`} />
            <Stat label="Avg shift" value={t.shiftCount ? formatHM(t.paidSeconds / t.shiftCount) : "—"} />
            <Stat label="Avg per hour" value={t.paidSeconds ? money(t.gross.div(t.paidSeconds).mul(3600)) : "—"} />
            <Stat label="Daily average" value={daysWorked ? money(t.gross.div(daysWorked)) : "—"} sub="per day worked" />
          </div>
          {t.overtimeSeconds > 0 && (
            <Card title="Overtime breakdown">
              <div className="text-sm tnum space-y-1">
                <div className="flex justify-between"><span className="text-muted">Regular {formatHM(t.regularSeconds)}</span><span>{money(t.regularPay)}</span></div>
                <div className="flex justify-between"><span className="text-muted">Overtime {formatHM(t.overtimeSeconds)} at {s.ot_multiplier}×</span><span>{money(t.overtimePay)}</span></div>
                <div className="flex justify-between font-bold border-t border-line pt-1"><span>Gross</span><span>{money(t.gross)}</span></div>
              </div>
            </Card>
          )}

          <Card title={byDay ? "Daily earnings" : "Weekly earnings"}>
            <BarsChart fmt={(v) => formatMoney(v, cur)} data={(byDay ? daily : weekly).map((d) => ({ label: formatDate(d.key, byDay ? (days <= 7 ? "EEE" : "d") : "MMM d"), sub: byDay ? formatDate(d.key) : `Week of ${formatDate(d.key, "MMM d")}`, value: d.totals.gross.toDecimalPlaces(2).toNumber() }))} />
          </Card>
          <Card title="Hours worked">
            <BarsChart color="var(--info)" fmt={(v) => `${v.toFixed(1)}h`} data={(byDay ? daily : weekly).map((d) => ({ label: formatDate(d.key, byDay ? (days <= 7 ? "EEE" : "d") : "MMM d"), sub: byDay ? formatDate(d.key) : `Week of ${formatDate(d.key, "MMM d")}`, value: d.totals.paidSeconds / 3600 }))} />
          </Card>
          <Card title="Earnings trend (cumulative)">
            <TrendChart fmt={(v) => formatMoney(v, cur)} data={trend} />
          </Card>
          {weekly.length > 1 && (
            <Card title="Weekly comparison">
              <BarsChart fmt={(v) => formatMoney(v, cur)} data={weekly.map((d) => ({ label: formatDate(d.key, "MMM d"), sub: `Week of ${formatDate(d.key, "MMM d")} · ${formatHM(d.totals.paidSeconds)}`, value: d.totals.gross.toDecimalPlaces(2).toNumber() }))} />
              <div className="mt-2 space-y-1 text-xs tnum">
                {weekly.slice(-4).reverse().map((d, i, arr) => {
                  const prev = arr[i + 1];
                  const delta = prev && prev.totals.gross.gt(0) ? d.totals.gross.sub(prev.totals.gross).div(prev.totals.gross).mul(100) : null;
                  return (
                    <div key={d.key} className="flex justify-between">
                      <span className="text-muted">Week of {formatDate(d.key, "MMM d")} · {formatHM(d.totals.paidSeconds)} · avg shift {d.totals.shiftCount ? formatHM(d.totals.paidSeconds / d.totals.shiftCount) : "—"}</span>
                      <span>
                        {money(d.totals.gross)} {delta && <span className={delta.gte(0) ? "text-live" : "text-danger"}>{delta.gte(0) ? "▲" : "▼"}{delta.abs().toFixed(0)}%</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
          {monthly.length > 1 && (
            <Card title="Monthly earnings">
              <BarsChart fmt={(v) => formatMoney(v, cur)} data={monthly.map((d) => ({ label: formatDate(d.key, "MMM"), sub: `${formatDate(d.key, "LLLL yyyy")} · ${formatHM(d.totals.paidSeconds)} · ${money(d.totals.gross.div(Math.max(1, new Set(piecesInRange(m.pieces, monthRange(d.key)).map((p) => p.day)).size)))}/day worked`, value: d.totals.gross.toDecimalPlaces(2).toNumber() }))} />
            </Card>
          )}

          <Card title="Lifetime">
            <div className="grid grid-cols-2 gap-2.5">
              <Stat label="Lifetime gross" value={money(m.lifetime.gross)} />
              <Stat label="Total hours" value={formatHM(m.lifetime.paidSeconds)} />
              <Stat label="Total shifts" value={m.lifetime.shiftCount} />
              <Stat label="Avg per hour" value={lifetimeAvgHour ? money(lifetimeAvgHour) : "—"} />
              <Stat label="Best week" value={m.bestWeek ? money(m.bestWeek.totals.gross) : "—"} sub={m.bestWeek ? `Week of ${formatDate(m.bestWeek.key, "MMM d, yyyy")}` : ""} />
              <Stat label="Best month" value={m.bestMonth ? money(m.bestMonth.totals.gross) : "—"} sub={m.bestMonth ? formatDate(m.bestMonth.key, "LLLL yyyy") : ""} />
            </div>
          </Card>

          <Card title="Reports">
            <p className="text-sm text-muted mb-3">Export {formatRange(range)} ({rangeShifts.length} shift{rangeShifts.length === 1 ? "" : "s"}). Pick a range above for weekly, monthly, pay-period or custom reports. Reports contain only your own records.</p>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-ghost" onClick={exportCsv}>
                <Icon name="download" size={18} /> CSV
              </button>
              <button className="btn btn-ghost" onClick={exportPdf} disabled={!!exporting}>
                {exporting ? <Spinner /> : <Icon name="file" size={18} />} PDF
              </button>
            </div>
            {exportErr && <div className="mt-2"><Banner tone="danger" icon="alert">{exportErr}</Banner></div>}
          </Card>
        </>
      )}
    </div>
  );
}
