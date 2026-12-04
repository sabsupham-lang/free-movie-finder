"use client";
import Link from "next/link";
import { DateTime } from "luxon";
import { useWork } from "@/components/WorkData";
import { ClockCard } from "@/components/ClockCard";
import { Banner, Card, Empty, Icon, Stat } from "@/components/ui";
import { BarsChart, TrendChart } from "@/components/Charts";
import { useNow } from "@/lib/useNow";
import { useMetrics } from "@/lib/useMetrics";
import { formatHM, formatHours, formatMoney, D, dec } from "@/lib/money";
import { diffDays, formatDate, formatRange } from "@/lib/periods";

function greeting(hour: number) {
  return hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export default function Dashboard() {
  const w = useWork();
  const s = w.settings!;
  const now = useNow(w.serverOffsetMs, 1000);
  const m = useMetrics(w.shifts, s, now, !!w.activeShift)!;
  const cur = s.currency;
  const money = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, cur);
  const local = DateTime.fromMillis(now, { zone: s.time_zone });
  const name = w.profile?.display_name?.split(" ")[0] ?? "";
  const hasData = w.shifts.length > 0;
  const avgPerHour = (t: { gross: InstanceType<typeof D>; paidSeconds: number }) => (t.paidSeconds > 0 ? money(t.gross.div(t.paidSeconds).mul(3600)) : "—");
  const weekAvgShift = m.weekTotals.shiftCount ? formatHM(m.weekTotals.paidSeconds / m.weekTotals.shiftCount) : "—";
  const periodDay = diffDays(m.period.start, m.today) + 1;
  const newPeriod = periodDay <= 2 && hasData;
  const weekChange = m.lastWeekTotals.gross.gt(0) ? m.weekTotals.gross.sub(m.lastWeekTotals.gross).div(m.lastWeekTotals.gross).mul(100) : null;

  return (
    <div className="space-y-4 fade-in">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">
          {greeting(local.hour)}
          {name && `, ${name}`}
        </h1>
        <div className="text-sm text-muted">{local.toFormat("cccc, LLLL d")}</div>
      </div>

      <ClockCard />

      {newPeriod && (
        <Banner tone="info" icon="wallet">
          A new pay period started {formatDate(m.period.start, "EEEE, MMM d")}. Last period&apos;s summary is in{" "}
          <Link href="/paychecks" className="underline font-semibold">Paychecks</Link>.
        </Banner>
      )}

      <Card title="Today" action={m.todayTotals.includesActive ? <span className="text-xs text-live font-semibold">live</span> : null}>
        <div className="grid grid-cols-2 gap-2.5">
          <Stat label="Paid hours" value={formatHM(m.todayTotals.paidSeconds)} sub={`${formatHours(m.todayTotals.paidSeconds)} h`} />
          <Stat label="Gross earnings" value={money(m.todayTotals.gross)} accent={m.todayTotals.includesActive} />
          <Stat label="Shifts" value={m.todayTotals.shiftCount} />
          <Stat label="Avg per hour" value={avgPerHour(m.todayTotals)} />
        </div>
      </Card>

      <Card title={`This week · ${formatRange(m.week)}`}>
        <div className="grid grid-cols-2 gap-2.5">
          <Stat label="Paid hours" value={formatHM(m.weekTotals.paidSeconds)} sub={`${formatHours(m.weekTotals.paidSeconds)} h`} />
          <Stat
            label="Gross earnings"
            value={money(m.weekTotals.gross)}
            sub={weekChange ? `${weekChange.gte(0) ? "▲" : "▼"} ${weekChange.abs().toFixed(0)}% vs last week` : m.lastWeekTotals.gross.gt(0) ? "" : "No data last week"}
          />
          <Stat label="Shifts" value={m.weekTotals.shiftCount} />
          <Stat label="Avg shift" value={weekAvgShift} />
        </div>
        {m.weekTotals.overtimeSeconds > 0 && (
          <div className="text-xs text-muted mt-2 tnum">
            Includes {formatHM(m.weekTotals.overtimeSeconds)} overtime (+{money(m.weekTotals.overtimePremium)} premium)
          </div>
        )}
        <div className="mt-3">
          <BarsChart
            height={140}
            fmt={(v) => formatMoney(v, cur)}
            data={m.weekDays.map((d) => ({ label: formatDate(d.key, "EEEEE"), sub: formatDate(d.key), value: d.totals.gross.toDecimalPlaces(2).toNumber() }))}
          />
        </div>
      </Card>

      <Card title="Pay period" action={<Link href="/paychecks" className="text-xs font-semibold text-live">Details</Link>}>
        <div className="flex items-baseline justify-between">
          <div className="text-sm">{formatRange(m.period)}</div>
          <div className="text-xs text-muted">Pay date ≈ {formatDate(m.period.payDate, "MMM d")}</div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 mt-3">
          <Stat label="Paid hours" value={formatHM(m.periodTotals.paidSeconds)} />
          <Stat label="Gross so far" value={money(m.periodTotals.gross)} />
          <Stat label="Est. deductions" value={s.tax_estimate_enabled ? money(m.periodDeductions.total) : "Not set"} sub={s.tax_estimate_enabled ? `${dec(s.tax_rate_percent).toString()}% + ${money(s.fixed_deductions)}` : "Set in Settings"} />
          <Stat label="Est. take-home" value={money(m.periodDeductions.net)} sub="so far · estimate" />
        </div>
        <div className="card-2 p-3 mt-2.5 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted">Projected paycheck (estimate)</div>
            <div className="text-xs text-faint">Gross {money(m.periodProjectedGross)} if you keep your current pace</div>
          </div>
          <div className="text-xl font-extrabold tnum">{money(m.periodProjectedNet)}</div>
        </div>
      </Card>

      <Card title="Work insights">
        {!hasData ? (
          <Empty title="No shifts yet">Clock in or add a past shift — insights appear once you have records. Nothing here is sample data.</Empty>
        ) : (
          <div className="space-y-4">
            <div>
              <div className="text-sm font-semibold mb-1">Earnings · last 14 days</div>
              <TrendChart height={150} fmt={(v) => formatMoney(v, cur)} data={m.last14.map((d) => ({ label: formatDate(d.key, "d"), sub: formatDate(d.key), value: d.totals.gross.toDecimalPlaces(2).toNumber() }))} />
            </div>
            <div>
              <div className="text-sm font-semibold mb-1">Hours · last 8 weeks</div>
              <BarsChart height={140} color="var(--info)" fmt={(v) => `${v.toFixed(1)}h`} data={m.last8Weeks.map((d) => ({ label: formatDate(d.key, "MMM d"), sub: `Week of ${formatDate(d.key, "MMM d")}`, value: d.totals.paidSeconds / 3600 }))} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Stat label="This vs last week" value={`${money(m.weekTotals.gross)}`} sub={`last week ${money(m.lastWeekTotals.gross)}`} />
              <Stat label="Consistency" value={`${m.consistency.daysWorked}/${m.consistency.outOf} days`} sub="worked in the last 4 weeks" />
              <Stat label="Best day" value={m.bestDay ? money(m.bestDay.totals.gross) : "—"} sub={m.bestDay ? formatDate(m.bestDay.key, "MMM d, yyyy") : ""} />
              <Stat label="Best week" value={m.bestWeek ? money(m.bestWeek.totals.gross) : "—"} sub={m.bestWeek ? `Week of ${formatDate(m.bestWeek.key, "MMM d")}` : ""} />
            </div>
            <Link href="/analytics" className="btn btn-ghost w-full">
              <Icon name="chart" size={18} /> Full analytics
            </Link>
          </div>
        )}
      </Card>

      {m.lastWeekTotals.paidSeconds > 0 && (
        <Card title={`Last week summary · ${formatRange(m.lastWeek)}`}>
          <div className="text-sm">
            You worked <b className="tnum">{formatHM(m.lastWeekTotals.paidSeconds)}</b> over <b>{m.lastWeekTotals.dayCount}</b> day{m.lastWeekTotals.dayCount === 1 ? "" : "s"} and earned <b className="tnum">{money(m.lastWeekTotals.gross)}</b> gross.
          </div>
        </Card>
      )}

      <p className="text-[0.7rem] text-faint text-center px-6">
        Gross figures are calculated from your recorded shifts. Deductions and take-home are your own estimates, not payroll amounts.
      </p>
    </div>
  );
}
