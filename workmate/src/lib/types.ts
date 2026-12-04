export type PaySchedule = "weekly" | "biweekly" | "semimonthly" | "custom";

export interface PaySettings {
  user_id: string;
  hourly_rate: string; // numeric as string — never a float
  currency: string;
  time_zone: string;
  pay_schedule: PaySchedule;
  period_anchor_date: string; // yyyy-MM-dd
  custom_period_days: number;
  pay_date_offset_days: number;
  week_start: number; // ISO 1 = Monday … 7 = Sunday
  tax_estimate_enabled: boolean;
  tax_rate_percent: string;
  fixed_deductions: string;
  overtime_enabled: boolean;
  ot_daily_threshold_hours: string | null;
  ot_weekly_threshold_hours: string | null;
  ot_multiplier: string;
  unpaid_breaks: boolean;
  long_shift_alert_hours: string;
  theme: "dark" | "light";
  updated_at?: string;
}

export interface BreakRecord {
  id: string;
  shift_id: string;
  started_at: string;
  ended_at: string | null;
  is_paid: boolean;
}

export interface Shift {
  id: string;
  user_id?: string;
  started_at: string;
  ended_at: string | null;
  hourly_rate: string | number;
  currency: string;
  paid_seconds: number | null;
  break_seconds: number | null;
  gross_earnings: string | number | null;
  notes: string | null;
  source: "clock" | "manual";
  version: number;
  is_edited: boolean;
  created_at?: string;
  updated_at?: string;
  breaks: BreakRecord[];
}

export interface PayPeriodRow {
  id: string;
  start_date: string;
  end_date: string;
  pay_date: string | null;
}

export interface PaycheckRow {
  id: string;
  pay_period_id: string;
  status: "expected" | "received";
  actual_gross: string | null;
  actual_net: string | null;
  received_on: string | null;
  estimated_gross_snapshot: string | null;
  estimated_net_snapshot: string | null;
  notes: string | null;
}

export interface Profile {
  id: string;
  display_name: string;
  is_owner: boolean;
}

export interface AuditEntry {
  id: string;
  entity: string;
  entity_id: string;
  action: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}
