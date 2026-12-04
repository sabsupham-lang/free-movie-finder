"use client";
import { useMemo } from "react";
import { buildPieces, engineSettings, estimateTakeHome, projectPeriod, series, totalsForRange, totalsOf, type Piece, type Totals, type EngineSettings, type DayBucket } from "./engine";
import { addDays, monthRange, payPeriodFor, today as todayIn, weekRange, type DateRange, type PayPeriod } from "./periods";
import type { PaySettings, Shift } from "./types";
import { ZERO, type Dec } from "./money";

export interface Metrics {
  es: EngineSettings;
  pieces: Piece[];
  today: string;
  todayTotals: Totals;
  week: DateRange;
  weekTotals: Totals;
  weekDays: DayBucket[];
  lastWeek: DateRange;
  lastWeekTotals: Totals;
  period: PayPeriod;
  periodTotals: Totals;
  periodProjectedGross: Dec;
  periodDeductions: ReturnType<typeof estimateTakeHome>;
  periodProjectedNet: Dec;
  lifetime: Totals;
  last14: DayBucket[];
  last8Weeks: DayBucket[];
  bestDay: DayBucket | null;
  bestWeek: DayBucket | null;
  bestMonth: DayBucket | null;
  consistency: { daysWorked: number; outOf: number };
}

function best(buckets: DayBucket[]): DayBucket | null {
  let b: DayBucket | null = null;
  for (const x of buckets) if (x.totals.gross.gt(0) && (!b || x.totals.gross.gt(b.totals.gross))) b = x;
  return b;
}

export function computeMetrics(shifts: Shift[], settings: PaySettings, nowMs: number): Metrics {
  const es = engineSettings(settings);
  const pieces = buildPieces(shifts, es, nowMs);
  const today = todayIn(settings.time_zone, nowMs);
  const week = weekRange(today, settings.week_start);
  const lastWeek = weekRange(addDays(week.start, -1), settings.week_start);
  const period = payPeriodFor(today, settings);
  const proj = projectPeriod(pieces, period, today, es);
  const periodDeductions = estimateTakeHome(proj.soFar.gross, settings);
  const projectedDeductions = estimateTakeHome(proj.projectedGross, settings);

  const firstDay = pieces.length ? pieces[0].day : today;
  const allDays = series(pieces, { start: firstDay, end: today }, "day", es);
  const allWeeks = series(pieces, { start: firstDay, end: today }, "week", es);
  const allMonths = series(pieces, { start: firstDay, end: today }, "month", es);
  const last28 = series(pieces, { start: addDays(today, -27), end: today }, "day", es);

  return {
    es,
    pieces,
    today,
    todayTotals: totalsForRange(pieces, { start: today, end: today }, es),
    week,
    weekTotals: totalsForRange(pieces, week, es),
    weekDays: series(pieces, week, "day", es),
    lastWeek,
    lastWeekTotals: totalsForRange(pieces, lastWeek, es),
    period,
    periodTotals: proj.soFar,
    periodProjectedGross: proj.projectedGross,
    periodDeductions,
    periodProjectedNet: projectedDeductions.net,
    lifetime: totalsOf(pieces, es.overtime.multiplier),
    last14: series(pieces, { start: addDays(today, -13), end: today }, "day", es),
    last8Weeks: series(pieces, { start: addDays(week.start, -49), end: week.end }, "week", es),
    bestDay: best(allDays),
    bestWeek: best(allWeeks),
    bestMonth: best(allMonths),
    consistency: { daysWorked: last28.filter((d) => d.totals.paidSeconds > 0).length, outOf: 28 },
  };
}

/** Memoised metrics. While a shift is active they refresh with `nowMs`; otherwise once a minute. */
export function useMetrics(shifts: Shift[], settings: PaySettings | null, nowMs: number, live: boolean): Metrics | null {
  const tick = live ? Math.floor(nowMs / 1000) : Math.floor(nowMs / 60000);
  return useMemo(
    () => (settings ? computeMetrics(shifts, settings, nowMs) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shifts, settings, tick],
  );
}

export { monthRange, ZERO };
