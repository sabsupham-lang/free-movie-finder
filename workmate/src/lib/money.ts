import Decimal from "decimal.js";

// Enough precision that dividing by 3600 never loses a cent across a lifetime of shifts.
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const ZERO = new D(0);

export function dec(v: string | number | null | undefined | Dec): Dec {
  if (v === null || v === undefined || v === "") return new D(0);
  return new D(v as Decimal.Value);
}

/** Pay for `seconds` of work at `rate` per hour, unrounded. */
export function payFor(seconds: number, rate: string | number | Dec, multiplier: string | number | Dec = 1): Dec {
  return new D(seconds).mul(dec(rate)).mul(dec(multiplier)).div(3600);
}

/** Round to cents only for display / storage of money amounts. */
export function toCents(v: Dec): Dec {
  return v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function formatMoney(v: Dec | string | number, currency = "USD", opts: { signed?: boolean } = {}): string {
  const d = toCents(dec(v as Dec));
  const n = d.toNumber(); // already rounded to 2 dp, safe for formatting
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      signDisplay: opts.signed ? "exceptZero" : "auto",
    }).format(n);
  } catch {
    return `${currency} ${d.toFixed(2)}`;
  }
}

export function formatHours(seconds: number, digits = 2): string {
  return new D(seconds).div(3600).toDecimalPlaces(digits, Decimal.ROUND_HALF_UP).toFixed(digits);
}

/** 3:07:45 style */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** 7h 05m style */
export function formatHM(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function isValidMoneyInput(v: string, maxDecimals = 4): boolean {
  return new RegExp(`^\\d{1,6}(\\.\\d{0,${maxDecimals}})?$`).test(v.trim());
}
