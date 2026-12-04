// Calendar helpers in the user's IANA time zone, and pay-period math.
import { DateTime } from "luxon";
import type { PaySettings } from "./types";

export type ISODate = string; // yyyy-MM-dd

export interface DateRange {
  /** inclusive first local date */
  start: ISODate;
  /** inclusive last local date */
  end: ISODate;
}

export interface PayPeriod extends DateRange {
  payDate: ISODate;
}

export function today(tz: string, nowMs = Date.now()): ISODate {
  return DateTime.fromMillis(nowMs, { zone: tz }).toISODate()!;
}

export function addDays(d: ISODate, n: number): ISODate {
  return DateTime.fromISO(d, { zone: "UTC" }).plus({ days: n }).toISODate()!;
}

export function diffDays(a: ISODate, b: ISODate): number {
  // b - a in whole days (calendar), safe across DST because computed in UTC.
  return Math.round(DateTime.fromISO(b, { zone: "UTC" }).diff(DateTime.fromISO(a, { zone: "UTC" }), "days").days);
}

/** Instant (ms) at which local date `d` begins in `tz`. */
export function startOfLocalDay(d: ISODate, tz: string): number {
  return DateTime.fromISO(d, { zone: tz }).startOf("day").toMillis();
}

/** [startMs, endMs) covering the inclusive local date range. */
export function rangeToInstants(r: DateRange, tz: string): [number, number] {
  return [startOfLocalDay(r.start, tz), startOfLocalDay(addDays(r.end, 1), tz)];
}

export function localDateOf(ms: number, tz: string): ISODate {
  return DateTime.fromMillis(ms, { zone: tz }).toISODate()!;
}

/** First day of the week containing `d`, with weeks starting on ISO weekday `weekStart`. */
export function weekStartOf(d: ISODate, weekStart: number): ISODate {
  const dt = DateTime.fromISO(d, { zone: "UTC" });
  const back = (dt.weekday - weekStart + 7) % 7;
  return dt.minus({ days: back }).toISODate()!;
}

export function weekRange(d: ISODate, weekStart: number): DateRange {
  const s = weekStartOf(d, weekStart);
  return { start: s, end: addDays(s, 6) };
}

export function monthRange(d: ISODate): DateRange {
  const dt = DateTime.fromISO(d, { zone: "UTC" });
  return { start: dt.startOf("month").toISODate()!, end: dt.endOf("month").toISODate()! };
}

function floorDiv(a: number, b: number) {
  return Math.floor(a / b);
}

/** The pay period that contains local date `d`. */
export function payPeriodFor(
  d: ISODate,
  s: Pick<PaySettings, "pay_schedule" | "period_anchor_date" | "custom_period_days" | "pay_date_offset_days">,
): PayPeriod {
  let start: ISODate;
  let end: ISODate;
  if (s.pay_schedule === "semimonthly") {
    const dt = DateTime.fromISO(d, { zone: "UTC" });
    if (dt.day <= 15) {
      start = dt.set({ day: 1 }).toISODate()!;
      end = dt.set({ day: 15 }).toISODate()!;
    } else {
      start = dt.set({ day: 16 }).toISODate()!;
      end = dt.endOf("month").toISODate()!;
    }
  } else {
    const len = s.pay_schedule === "weekly" ? 7 : s.pay_schedule === "biweekly" ? 14 : Math.max(1, s.custom_period_days);
    const k = floorDiv(diffDays(s.period_anchor_date, d), len);
    start = addDays(s.period_anchor_date, k * len);
    end = addDays(start, len - 1);
  }
  return { start, end, payDate: addDays(end, s.pay_date_offset_days) };
}

/** Pay periods overlapping [from, to], oldest first. */
export function payPeriodsBetween(from: ISODate, to: ISODate, s: Parameters<typeof payPeriodFor>[1]): PayPeriod[] {
  const out: PayPeriod[] = [];
  let p = payPeriodFor(from, s);
  let guard = 0;
  while (p.start <= to && guard++ < 1000) {
    out.push(p);
    p = payPeriodFor(addDays(p.end, 1), s);
  }
  return out;
}

export function formatDate(d: ISODate, fmt = "EEE, MMM d"): string {
  return DateTime.fromISO(d, { zone: "UTC" }).toFormat(fmt);
}

export function formatRange(r: DateRange): string {
  const a = DateTime.fromISO(r.start, { zone: "UTC" });
  const b = DateTime.fromISO(r.end, { zone: "UTC" });
  if (r.start === r.end) return a.toFormat("MMM d, yyyy");
  if (a.year !== b.year) return `${a.toFormat("MMM d, yyyy")} – ${b.toFormat("MMM d, yyyy")}`;
  if (a.month !== b.month) return `${a.toFormat("MMM d")} – ${b.toFormat("MMM d, yyyy")}`;
  return `${a.toFormat("MMM d")} – ${b.toFormat("d, yyyy")}`;
}

export function formatTime(iso: string | number, tz: string): string {
  const dt = typeof iso === "number" ? DateTime.fromMillis(iso, { zone: tz }) : DateTime.fromISO(iso, { zone: tz });
  return dt.toFormat("h:mm a");
}

export function formatDateTime(iso: string, tz: string): string {
  return DateTime.fromISO(iso, { zone: tz }).toFormat("EEE, MMM d · h:mm a");
}

export function isValidTimeZone(tz: string): boolean {
  return DateTime.local().setZone(tz).isValid;
}
