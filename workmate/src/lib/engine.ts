// The WORKMATE earnings engine.
//
// Every figure in the app is derived here from stored shift records:
//   1. Each shift becomes "paid intervals": [start, end) minus unpaid breaks
//      (an active shift runs until `now`; an open unpaid break until `now`).
//   2. Paid intervals are split at local midnights in the user's time zone,
//      so a shift that crosses midnight counts toward both days, and DST days
//      of 23/25 hours are handled by working with real instants.
//   3. Pieces are classified chronologically as regular or overtime using the
//      user's optional daily / weekly thresholds (daily overtime hours do not
//      also count toward the weekly threshold).
//   4. Money = seconds × the shift's own hourly-rate snapshot ÷ 3600, in
//      decimal arithmetic, rounded to cents only for display.
import { DateTime } from "luxon";
import { D, dec, payFor, ZERO, type Dec } from "./money";
import { addDays, localDateOf, rangeToInstants, weekStartOf, type DateRange, type ISODate } from "./periods";
import type { PaySettings, Shift } from "./types";

export interface Interval {
  start: number;
  end: number;
}

export interface Piece {
  shiftId: string;
  start: number;
  end: number;
  seconds: number;
  regularSeconds: number;
  overtimeSeconds: number;
  rate: Dec;
  day: ISODate;
  week: ISODate;
  active: boolean;
}

export interface OvertimeRules {
  enabled: boolean;
  dailyThresholdSeconds: number | null;
  weeklyThresholdSeconds: number | null;
  multiplier: Dec;
}

export interface EngineSettings {
  timeZone: string;
  weekStart: number;
  overtime: OvertimeRules;
}

export function engineSettings(s: PaySettings): EngineSettings {
  return {
    timeZone: s.time_zone,
    weekStart: s.week_start,
    overtime: {
      enabled: s.overtime_enabled,
      dailyThresholdSeconds: s.ot_daily_threshold_hours ? dec(s.ot_daily_threshold_hours).mul(3600).round().toNumber() : null,
      weeklyThresholdSeconds: s.ot_weekly_threshold_hours ? dec(s.ot_weekly_threshold_hours).mul(3600).round().toNumber() : null,
      multiplier: dec(s.ot_multiplier || 1.5),
    },
  };
}

const ms = (iso: string) => new Date(iso).getTime();
const floorSec = (t: number) => Math.floor(t / 1000) * 1000;

/** Paid time of one shift as non-overlapping intervals (ms, whole seconds). */
export function paidIntervals(shift: Shift, nowMs: number): Interval[] {
  const start = ms(shift.started_at);
  const end = shift.ended_at ? ms(shift.ended_at) : Math.max(start, floorSec(nowMs));
  if (end <= start) return [];
  const unpaid = (shift.breaks ?? [])
    .filter((b) => !b.is_paid)
    .map((b) => ({ start: Math.max(start, ms(b.started_at)), end: Math.min(end, b.ended_at ? ms(b.ended_at) : end) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  let cursor = start;
  for (const b of unpaid) {
    if (b.start > cursor) out.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (end > cursor) out.push({ start: cursor, end });
  return out;
}

export function shiftPaidSeconds(shift: Shift, nowMs: number): number {
  return paidIntervals(shift, nowMs).reduce((s, i) => s + (i.end - i.start) / 1000, 0);
}

export function shiftUnpaidBreakSeconds(shift: Shift, nowMs: number): number {
  const start = ms(shift.started_at);
  const end = shift.ended_at ? ms(shift.ended_at) : Math.max(start, floorSec(nowMs));
  return Math.max(0, (end - start) / 1000 - shiftPaidSeconds(shift, nowMs));
}

/** Base pay (before any overtime premium) of one shift at its own rate snapshot. */
export function shiftBasePay(shift: Shift, nowMs: number): Dec {
  return payFor(shiftPaidSeconds(shift, nowMs), shift.hourly_rate);
}

/** Split an interval at local midnights. */
function splitAtMidnights(iv: Interval, tz: string): Interval[] {
  const out: Interval[] = [];
  let s = iv.start;
  while (s < iv.end) {
    const nextMidnight = DateTime.fromMillis(s, { zone: tz }).startOf("day").plus({ days: 1 }).toMillis();
    const e = Math.min(iv.end, nextMidnight);
    out.push({ start: s, end: e });
    s = e;
  }
  return out;
}

/** All paid pieces of all shifts, split by local day and classified regular / overtime. */
export function buildPieces(shifts: Shift[], settings: EngineSettings, nowMs: number): Piece[] {
  const raw: Omit<Piece, "regularSeconds" | "overtimeSeconds">[] = [];
  for (const sh of shifts) {
    const rate = dec(sh.hourly_rate);
    for (const iv of paidIntervals(sh, nowMs)) {
      for (const p of splitAtMidnights(iv, settings.timeZone)) {
        const day = localDateOf(p.start, settings.timeZone);
        raw.push({
          shiftId: sh.id,
          start: p.start,
          end: p.end,
          seconds: (p.end - p.start) / 1000,
          rate,
          day,
          week: weekStartOf(day, settings.weekStart),
          active: !sh.ended_at,
        });
      }
    }
  }
  raw.sort((a, b) => a.start - b.start);

  const ot = settings.overtime;
  const daily = ot.enabled && ot.dailyThresholdSeconds ? ot.dailyThresholdSeconds : Infinity;
  const weekly = ot.enabled && ot.weeklyThresholdSeconds ? ot.weeklyThresholdSeconds : Infinity;
  const dayTotal = new Map<string, number>();
  const weekRegular = new Map<string, number>();
  return raw.map((p) => {
    const dt = dayTotal.get(p.day) ?? 0;
    const wr = weekRegular.get(p.week) ?? 0;
    const regular = Math.max(0, Math.min(p.seconds, daily - dt, weekly - wr));
    dayTotal.set(p.day, dt + p.seconds);
    weekRegular.set(p.week, wr + regular);
    return { ...p, regularSeconds: regular, overtimeSeconds: p.seconds - regular };
  });
}

export interface Totals {
  paidSeconds: number;
  regularSeconds: number;
  overtimeSeconds: number;
  regularPay: Dec;
  overtimePay: Dec;
  /** overtimePay minus what those hours would have earned at the regular rate */
  overtimePremium: Dec;
  gross: Dec;
  shiftCount: number;
  dayCount: number;
  includesActive: boolean;
}

export function emptyTotals(): Totals {
  return {
    paidSeconds: 0,
    regularSeconds: 0,
    overtimeSeconds: 0,
    regularPay: ZERO,
    overtimePay: ZERO,
    overtimePremium: ZERO,
    gross: ZERO,
    shiftCount: 0,
    dayCount: 0,
    includesActive: false,
  };
}

export function totalsOf(pieces: Piece[], multiplier: Dec): Totals {
  const t = emptyTotals();
  const shifts = new Set<string>();
  const days = new Set<string>();
  let reg = new D(0);
  let otp = new D(0);
  let prem = new D(0);
  for (const p of pieces) {
    t.paidSeconds += p.seconds;
    t.regularSeconds += p.regularSeconds;
    t.overtimeSeconds += p.overtimeSeconds;
    reg = reg.add(payFor(p.regularSeconds, p.rate));
    if (p.overtimeSeconds > 0) {
      otp = otp.add(payFor(p.overtimeSeconds, p.rate, multiplier));
      prem = prem.add(payFor(p.overtimeSeconds, p.rate, multiplier.sub(1)));
    }
    shifts.add(p.shiftId);
    days.add(p.day);
    if (p.active) t.includesActive = true;
  }
  t.regularPay = reg;
  t.overtimePay = otp;
  t.overtimePremium = prem;
  t.gross = reg.add(otp);
  t.shiftCount = shifts.size;
  t.dayCount = days.size;
  return t;
}

export function piecesInRange(pieces: Piece[], r: DateRange): Piece[] {
  return pieces.filter((p) => p.day >= r.start && p.day <= r.end);
}

export function totalsForRange(pieces: Piece[], r: DateRange, settings: EngineSettings): Totals {
  return totalsOf(piecesInRange(pieces, r), settings.overtime.multiplier);
}

export interface DayBucket {
  key: ISODate;
  totals: Totals;
}

/** Bucket pieces by day / week / month across an inclusive range (empty buckets included). */
export function series(pieces: Piece[], r: DateRange, by: "day" | "week" | "month", settings: EngineSettings): DayBucket[] {
  const keyOf = (d: ISODate) => (by === "day" ? d : by === "week" ? weekStartOf(d, settings.weekStart) : d.slice(0, 7) + "-01");
  const keys: ISODate[] = [];
  let d = r.start;
  let guard = 0;
  while (d <= r.end && guard++ < 5000) {
    const k = keyOf(d);
    if (keys[keys.length - 1] !== k) keys.push(k);
    d = addDays(d, 1);
  }
  const groups = new Map<string, Piece[]>(keys.map((k) => [k, []]));
  for (const p of piecesInRange(pieces, r)) groups.get(keyOf(p.day))?.push(p);
  return keys.map((k) => ({ key: k, totals: totalsOf(groups.get(k) ?? [], settings.overtime.multiplier) }));
}

export interface Deductions {
  taxEstimate: Dec;
  fixed: Dec;
  total: Dec;
  net: Dec;
}

/** Estimated deductions and take-home for a gross amount (estimates only). */
export function estimateTakeHome(gross: Dec, s: Pick<PaySettings, "tax_estimate_enabled" | "tax_rate_percent" | "fixed_deductions">, includeFixed = true): Deductions {
  if (!s.tax_estimate_enabled) return { taxEstimate: ZERO, fixed: ZERO, total: ZERO, net: gross };
  const tax = gross.mul(dec(s.tax_rate_percent)).div(100);
  const fixed = includeFixed && gross.gt(0) ? dec(s.fixed_deductions) : ZERO;
  const total = D.min(gross, tax.add(fixed));
  return { taxEstimate: tax, fixed, total, net: gross.sub(total) };
}

/**
 * Paycheck projection for a period still in progress: actual earnings so far
 * plus, optionally, the average daily earnings of worked days applied to the
 * remaining days at the same work frequency. Clearly an estimate.
 */
export function projectPeriod(pieces: Piece[], period: DateRange, todayDate: ISODate, settings: EngineSettings): { soFar: Totals; projectedGross: Dec; remainingDays: number } {
  const soFar = totalsForRange(pieces, period, settings);
  if (todayDate > period.end) return { soFar, projectedGross: soFar.gross, remainingDays: 0 };
  const elapsedEnd = todayDate < period.start ? null : todayDate;
  const elapsedDays = elapsedEnd ? Math.round((Date.parse(elapsedEnd) - Date.parse(period.start)) / 86400000) + 1 : 0;
  const totalDays = Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86400000) + 1;
  const remainingDays = totalDays - elapsedDays;
  if (elapsedDays === 0 || soFar.gross.isZero()) return { soFar, projectedGross: soFar.gross, remainingDays };
  const perElapsedDay = soFar.gross.div(elapsedDays);
  return { soFar, projectedGross: soFar.gross.add(perElapsedDay.mul(remainingDays)), remainingDays };
}

export function instantsOf(r: DateRange, tz: string) {
  return rangeToInstants(r, tz);
}
