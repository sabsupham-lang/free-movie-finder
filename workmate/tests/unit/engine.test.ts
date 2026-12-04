import { describe, it, expect } from "vitest";
import { buildPieces, engineSettings, totalsForRange, series, estimateTakeHome, shiftPaidSeconds, shiftBasePay, projectPeriod, type EngineSettings } from "@/lib/engine";
import { payPeriodFor, payPeriodsBetween, weekRange, monthRange, rangeToInstants, today } from "@/lib/periods";
import { dec, formatMoney, payFor, formatDuration, formatHours } from "@/lib/money";
import type { PaySettings, Shift } from "@/lib/types";

const baseSettings: PaySettings = {
  user_id: "u",
  hourly_rate: "17.25",
  currency: "USD",
  time_zone: "America/New_York",
  pay_schedule: "biweekly",
  period_anchor_date: "2026-11-02",
  custom_period_days: 14,
  pay_date_offset_days: 5,
  week_start: 1,
  tax_estimate_enabled: false,
  tax_rate_percent: "0",
  fixed_deductions: "0",
  overtime_enabled: false,
  ot_daily_threshold_hours: null,
  ot_weekly_threshold_hours: null,
  ot_multiplier: "1.5",
  unpaid_breaks: false,
  long_shift_alert_hours: "12",
  theme: "dark",
};

let n = 0;
function shift(start: string, end: string | null, rate: string | number = "17.25", breaks: { s: string; e: string | null; paid?: boolean }[] = []): Shift {
  const id = `s${++n}`;
  return {
    id,
    started_at: start,
    ended_at: end,
    hourly_rate: rate,
    currency: "USD",
    paid_seconds: null,
    break_seconds: null,
    gross_earnings: null,
    notes: null,
    source: "manual",
    version: 1,
    is_edited: false,
    breaks: breaks.map((b, i) => ({ id: `${id}b${i}`, shift_id: id, started_at: b.s, ended_at: b.e, is_paid: b.paid ?? false })),
  };
}

const S = (over: Partial<PaySettings> = {}): EngineSettings => engineSettings({ ...baseSettings, ...over });
const NOW = Date.parse("2026-12-04T20:00:00Z");

describe("earnings and hours", () => {
  it("gross = paid hours × hourly rate, kept exact until display", () => {
    const sh = shift("2026-11-02T14:00:00Z", "2026-11-02T22:00:00Z");
    expect(shiftPaidSeconds(sh, NOW)).toBe(8 * 3600);
    expect(shiftBasePay(sh, NOW).toString()).toBe("138");
  });

  it("partial hours are not rounded prematurely", () => {
    // 1 h 7 min 13 s at $17.25 = 4033 s × 17.25 / 3600 = 19.32479166…
    const sh = shift("2026-11-02T14:00:00Z", "2026-11-02T15:07:13Z");
    const pay = shiftBasePay(sh, NOW);
    expect(pay.toFixed(6)).toBe("19.324792");
    expect(formatMoney(pay)).toBe("$19.32");
    // Many tiny shifts must sum exactly, not accumulate rounding error.
    const shifts = Array.from({ length: 30 }, (_, i) => shift(`2026-10-${String(i + 1).padStart(2, "0")}T14:00:00Z`, `2026-10-${String(i + 1).padStart(2, "0")}T14:00:31Z`, "10.01"));
    const t = totalsForRange(buildPieces(shifts, S(), NOW), { start: "2026-10-01", end: "2026-10-31" }, S());
    // 30 × 31 s × 10.01 / 3600 = 2.5859166…  (per-shift rounding would give 30 × $0.09 = $2.70)
    expect(t.gross.toFixed(4)).toBe("2.5859");
    expect(formatMoney(t.gross)).toBe("$2.59");
  });

  it("matches the database's per-shift rounding to well under a cent", () => {
    const sh = shift("2026-11-02T14:00:00Z", "2026-11-02T21:13:47Z", "23.3333");
    const dbValue = dec(shiftPaidSeconds(sh, NOW)).mul("23.3333").div(3600).toDecimalPlaces(6);
    expect(shiftBasePay(sh, NOW).sub(dbValue).abs().lt("0.000001")).toBe(true);
  });

  it("counts multiple shifts on the same day", () => {
    const shifts = [shift("2026-11-03T13:00:00Z", "2026-11-03T16:00:00Z"), shift("2026-11-03T18:00:00Z", "2026-11-03T20:30:00Z")];
    const t = totalsForRange(buildPieces(shifts, S(), NOW), { start: "2026-11-03", end: "2026-11-03" }, S());
    expect(t.paidSeconds).toBe(5.5 * 3600);
    expect(t.shiftCount).toBe(2);
    expect(t.gross.toString()).toBe("94.875");
  });

  it("splits a shift that crosses midnight between the two local days", () => {
    // 22:00 → 06:00 New York time (EST, UTC-5)
    const sh = shift("2026-11-06T03:00:00Z", "2026-11-06T11:00:00Z", 20);
    const pieces = buildPieces([sh], S(), NOW);
    const d1 = totalsForRange(pieces, { start: "2026-11-05", end: "2026-11-05" }, S());
    const d2 = totalsForRange(pieces, { start: "2026-11-06", end: "2026-11-06" }, S());
    expect(d1.paidSeconds).toBe(2 * 3600);
    expect(d2.paidSeconds).toBe(6 * 3600);
    expect(d1.gross.add(d2.gross).toString()).toBe("160");
  });

  it("uses each shift's own rate after a pay-rate change", () => {
    const shifts = [shift("2026-11-02T14:00:00Z", "2026-11-02T18:00:00Z", "15"), shift("2026-11-03T14:00:00Z", "2026-11-03T18:00:00Z", "20")];
    const t = totalsForRange(buildPieces(shifts, S(), NOW), { start: "2026-11-01", end: "2026-11-30" }, S());
    expect(t.gross.toString()).toBe("140");
  });

  it("deducts unpaid breaks but not paid breaks", () => {
    const unpaid = shift("2026-11-02T14:00:00Z", "2026-11-02T22:30:00Z", "20", [{ s: "2026-11-02T18:00:00Z", e: "2026-11-02T18:30:00Z" }]);
    expect(shiftPaidSeconds(unpaid, NOW)).toBe(8 * 3600);
    const paid = shift("2026-11-02T14:00:00Z", "2026-11-02T22:30:00Z", "20", [{ s: "2026-11-02T18:00:00Z", e: "2026-11-02T18:30:00Z", paid: true }]);
    expect(shiftPaidSeconds(paid, NOW)).toBe(8.5 * 3600);
    // Overlapping / out-of-range break data never double-deducts.
    const weird = shift("2026-11-02T14:00:00Z", "2026-11-02T16:00:00Z", "20", [
      { s: "2026-11-02T13:00:00Z", e: "2026-11-02T14:30:00Z" },
      { s: "2026-11-02T14:15:00Z", e: "2026-11-02T14:45:00Z" },
    ]);
    expect(shiftPaidSeconds(weird, NOW)).toBe(75 * 60);
  });

  it("computes an active shift live from its stored start time", () => {
    const now = Date.parse("2026-12-04T20:00:00.750Z");
    const active = shift("2026-12-04T17:30:00Z", null, "18", [{ s: "2026-12-04T19:45:00Z", e: null }]);
    // 2.5 h elapsed, the last 15 min on an open unpaid break
    expect(shiftPaidSeconds(active, now)).toBe(2.25 * 3600);
    expect(shiftBasePay(active, now).toString()).toBe("40.5");
    const t = totalsForRange(buildPieces([active], S(), now), { start: "2026-12-04", end: "2026-12-04" }, S());
    expect(t.includesActive).toBe(true);
  });
});

describe("daylight saving time", () => {
  it("fall back: an overnight shift is 9 real hours, all paid", () => {
    // America/New_York falls back 2026-11-01 02:00 EDT → 01:00 EST.
    // 22:00 EDT Oct 31 (02:00Z Nov 1) → 06:00 EST Nov 1 (11:00Z) = 9 hours.
    const sh = shift("2026-11-01T02:00:00Z", "2026-11-01T11:00:00Z", 20);
    const pieces = buildPieces([sh], S(), NOW);
    expect(totalsForRange(pieces, { start: "2026-10-31", end: "2026-10-31" }, S()).paidSeconds).toBe(2 * 3600);
    expect(totalsForRange(pieces, { start: "2026-11-01", end: "2026-11-01" }, S()).paidSeconds).toBe(7 * 3600);
    expect(totalsForRange(pieces, { start: "2026-10-31", end: "2026-11-01" }, S()).gross.toString()).toBe("180");
  });

  it("spring forward: an overnight shift is 7 real hours", () => {
    // 2026-03-08 02:00 EST → 03:00 EDT. 22:00 EST Mar 7 (03:00Z Mar 8) → 06:00 EDT Mar 8 (10:00Z) = 7 hours.
    const sh = shift("2026-03-08T03:00:00Z", "2026-03-08T10:00:00Z", 20);
    const pieces = buildPieces([sh], S(), NOW);
    expect(totalsForRange(pieces, { start: "2026-03-07", end: "2026-03-07" }, S()).paidSeconds).toBe(2 * 3600);
    expect(totalsForRange(pieces, { start: "2026-03-08", end: "2026-03-08" }, S()).paidSeconds).toBe(5 * 3600);
  });

  it("local day boundaries follow the user's time zone", () => {
    const [a, b] = rangeToInstants({ start: "2026-11-01", end: "2026-11-01" }, "America/New_York");
    expect((b - a) / 3600000).toBe(25); // the fall-back day has 25 hours
    expect(today("Asia/Tokyo", Date.parse("2026-12-04T20:00:00Z"))).toBe("2026-12-05");
  });
});

describe("overtime (optional)", () => {
  it("is off by default — long days are all regular time", () => {
    const sh = shift("2026-11-02T12:00:00Z", "2026-11-03T00:00:00Z", 20); // 12 h
    const t = totalsForRange(buildPieces([sh], S(), NOW), { start: "2026-11-01", end: "2026-11-30" }, S());
    expect(t.overtimeSeconds).toBe(0);
    expect(t.gross.toString()).toBe("240");
  });

  it("daily threshold: hours beyond it are paid at the multiplier", () => {
    const settings = S({ overtime_enabled: true, ot_daily_threshold_hours: "8", ot_multiplier: "1.5" });
    const sh = shift("2026-11-02T13:00:00Z", "2026-11-02T23:00:00Z", 20); // 10 h, all on Nov 2 local
    const t = totalsForRange(buildPieces([sh], settings, NOW), { start: "2026-11-02", end: "2026-11-02" }, settings);
    expect(t.regularSeconds).toBe(8 * 3600);
    expect(t.overtimeSeconds).toBe(2 * 3600);
    expect(t.regularPay.toString()).toBe("160");
    expect(t.overtimePay.toString()).toBe("60");
    expect(t.overtimePremium.toString()).toBe("20");
    expect(t.gross.toString()).toBe("220");
  });

  it("weekly threshold: hours beyond 40 in the user's week", () => {
    const settings = S({ overtime_enabled: true, ot_weekly_threshold_hours: "40", ot_multiplier: "1.5" });
    // Mon–Fri Nov 2–6, 9 h each = 45 h
    const shifts = [2, 3, 4, 5, 6].map((d) => shift(`2026-11-0${d}T13:00:00Z`, `2026-11-0${d}T22:00:00Z`, 20));
    const t = totalsForRange(buildPieces(shifts, settings, NOW), weekRange("2026-11-04", 1), settings);
    expect(t.regularSeconds).toBe(40 * 3600);
    expect(t.overtimeSeconds).toBe(5 * 3600);
    expect(t.gross.toString()).toBe(String(40 * 20 + 5 * 30));
  });

  it("daily overtime hours do not double count toward the weekly threshold", () => {
    const settings = S({ overtime_enabled: true, ot_daily_threshold_hours: "8", ot_weekly_threshold_hours: "40" });
    // Five 10-hour days: daily OT 2h/day = 10 h; regular 8h/day = 40 h; weekly adds nothing.
    const shifts = [2, 3, 4, 5, 6].map((d) => shift(`2026-11-0${d}T12:00:00Z`, `2026-11-0${d}T22:00:00Z`, 20));
    const t = totalsForRange(buildPieces(shifts, settings, NOW), weekRange("2026-11-02", 1), settings);
    expect(t.regularSeconds).toBe(40 * 3600);
    expect(t.overtimeSeconds).toBe(10 * 3600);
  });

  it("weekly overtime context is kept when a pay period starts mid-week", () => {
    const settings = S({ overtime_enabled: true, ot_weekly_threshold_hours: "40" });
    const shifts = [2, 3, 4, 5, 6].map((d) => shift(`2026-11-0${d}T13:00:00Z`, `2026-11-0${d}T22:00:00Z`, 20));
    // Only Thursday–Friday fall inside this range, but Friday's hours are still past 40 for the week.
    const t = totalsForRange(buildPieces(shifts, settings, NOW), { start: "2026-11-05", end: "2026-11-06" }, settings);
    expect(t.regularSeconds).toBe(13 * 3600);
    expect(t.overtimeSeconds).toBe(5 * 3600);
  });
});

describe("pay periods", () => {
  const p = (over: Partial<PaySettings>) => ({ ...baseSettings, ...over });

  it("weekly and biweekly periods repeat from the anchor date, including before it", () => {
    expect(payPeriodFor("2026-11-02", p({ pay_schedule: "biweekly" }))).toEqual({ start: "2026-11-02", end: "2026-11-15", payDate: "2026-11-20" });
    expect(payPeriodFor("2026-11-15", p({ pay_schedule: "biweekly" })).end).toBe("2026-11-15");
    expect(payPeriodFor("2026-11-16", p({ pay_schedule: "biweekly" })).start).toBe("2026-11-16");
    expect(payPeriodFor("2026-10-25", p({ pay_schedule: "biweekly" }))).toMatchObject({ start: "2026-10-19", end: "2026-11-01" });
    expect(payPeriodFor("2026-11-10", p({ pay_schedule: "weekly" }))).toMatchObject({ start: "2026-11-09", end: "2026-11-15" });
  });

  it("semi-monthly periods are the 1st–15th and 16th–end of month", () => {
    expect(payPeriodFor("2026-02-20", p({ pay_schedule: "semimonthly", pay_date_offset_days: 0 }))).toEqual({ start: "2026-02-16", end: "2026-02-28", payDate: "2026-02-28" });
    expect(payPeriodFor("2028-02-29", p({ pay_schedule: "semimonthly" })).end).toBe("2028-02-29");
    expect(payPeriodFor("2026-12-15", p({ pay_schedule: "semimonthly" }))).toMatchObject({ start: "2026-12-01", end: "2026-12-15" });
  });

  it("custom-length periods", () => {
    expect(payPeriodFor("2026-11-12", p({ pay_schedule: "custom", custom_period_days: 10 }))).toMatchObject({ start: "2026-11-12", end: "2026-11-21" });
  });

  it("lists consecutive periods without gaps", () => {
    const list = payPeriodsBetween("2026-10-01", "2026-12-31", p({ pay_schedule: "semimonthly" }));
    expect(list.map((x) => x.start)).toEqual(["2026-10-01", "2026-10-16", "2026-11-01", "2026-11-16", "2026-12-01", "2026-12-16"]);
  });

  it("a shift crossing a pay-period boundary at local midnight is split between periods", () => {
    // Biweekly boundary: Nov 15 → Nov 16 (local). Shift 20:00 Nov 15 → 04:00 Nov 16 EST.
    const sh = shift("2026-11-16T01:00:00Z", "2026-11-16T09:00:00Z", 25);
    const pieces = buildPieces([sh], S(), NOW);
    const p1 = payPeriodFor("2026-11-15", p({}));
    const p2 = payPeriodFor("2026-11-16", p({}));
    expect(totalsForRange(pieces, p1, S()).paidSeconds).toBe(4 * 3600);
    expect(totalsForRange(pieces, p2, S()).paidSeconds).toBe(4 * 3600);
  });

  it("week and month ranges respect the configured week start", () => {
    expect(weekRange("2026-12-04", 1)).toEqual({ start: "2026-11-30", end: "2026-12-06" });
    expect(weekRange("2026-12-04", 7)).toEqual({ start: "2026-11-29", end: "2026-12-05" });
    expect(monthRange("2026-02-10")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
  });

  it("projects a paycheck from actual earnings so far (estimate)", () => {
    const shifts = [shift("2026-11-02T14:00:00Z", "2026-11-02T22:00:00Z", 20)]; // $160 on day 1
    const pieces = buildPieces(shifts, S(), NOW);
    const r = projectPeriod(pieces, { start: "2026-11-02", end: "2026-11-15" }, "2026-11-03", S());
    expect(r.soFar.gross.toString()).toBe("160");
    expect(r.remainingDays).toBe(12);
    expect(r.projectedGross.toString()).toBe(String(160 + 80 * 12));
    const done = projectPeriod(pieces, { start: "2026-11-02", end: "2026-11-15" }, "2026-11-20", S());
    expect(done.projectedGross.toString()).toBe("160");
  });
});

describe("take-home estimates", () => {
  it("are equal to gross when no deductions are configured", () => {
    expect(estimateTakeHome(dec("1000"), baseSettings).net.toString()).toBe("1000");
  });
  it("subtract the configured percentage and fixed amount", () => {
    const r = estimateTakeHome(dec("1000"), { tax_estimate_enabled: true, tax_rate_percent: "18.5", fixed_deductions: "25" });
    expect(r.taxEstimate.toString()).toBe("185");
    expect(r.total.toString()).toBe("210");
    expect(r.net.toString()).toBe("790");
  });
  it("never goes below zero", () => {
    const r = estimateTakeHome(dec("10"), { tax_estimate_enabled: true, tax_rate_percent: "10", fixed_deductions: "50" });
    expect(r.net.toString()).toBe("0");
  });
});

describe("series and formatting", () => {
  it("daily series includes empty days", () => {
    const pieces = buildPieces([shift("2026-11-03T14:00:00Z", "2026-11-03T15:00:00Z", 10)], S(), NOW);
    const s = series(pieces, { start: "2026-11-02", end: "2026-11-04" }, "day", S());
    expect(s.map((b) => [b.key, b.totals.gross.toString()])).toEqual([["2026-11-02", "0"], ["2026-11-03", "10"], ["2026-11-04", "0"]]);
    const m = series(pieces, { start: "2026-10-15", end: "2026-11-20" }, "month", S());
    expect(m.map((b) => b.key)).toEqual(["2026-10-01", "2026-11-01"]);
  });
  it("formats money and time", () => {
    expect(formatMoney(payFor(4033, "17.25"))).toBe("$19.32");
    expect(formatMoney(dec("1234.565"))).toBe("$1,234.57");
    expect(formatMoney(dec("10"), "EUR")).toBe("€10.00");
    expect(formatDuration(3 * 3600 + 7 * 60 + 45)).toBe("3:07:45");
    expect(formatHours(5400)).toBe("1.50");
  });
});
