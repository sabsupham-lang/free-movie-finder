"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DateTime } from "luxon";
import { useWork } from "@/components/WorkData";
import { useSupabase } from "@/components/ConfigProvider";
import { Banner, Card, Field, Icon, PageTitle, Spinner, Toggle } from "@/components/ui";
import { isValidMoneyInput, formatMoney } from "@/lib/money";
import { isValidTimeZone } from "@/lib/periods";
import { downloadBlob, shiftsToCsv } from "@/lib/reports";
import type { PaySettings } from "@/lib/types";
import { startRegistration } from "@simplewebauthn/browser";

const CURRENCIES = ["USD", "CAD", "EUR", "GBP", "AUD", "NZD", "MXN", "JPY", "INR", "PHP", "BRL", "ZAR", "CHF", "SEK", "NOK", "DKK", "PLN", "SGD", "HKD"];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function zones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
  } catch {
    return ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "UTC"];
  }
}

export default function SettingsPage() {
  const w = useWork();
  const s = w.settings!;
  return (
    <div className="space-y-4 fade-in">
      <PageTitle title="Settings" sub="Only you can see or change these." />
      <PaySettingsCard />
      <ProfileCard />
      {w.profile?.is_owner && <InviteCard />}
      <SecurityCard />
      <BackupCard />
      <InstallCard />
      <Card title="Privacy">
        <ul className="text-sm text-muted space-y-1.5 list-disc pl-5">
          <li>Your account is completely separate. The other WORKMATE user cannot see your rate, shifts, earnings, paychecks, reports or settings — this is enforced by the database itself (Row Level Security), not just hidden in the app.</li>
          <li>There are no shared or combined dashboards.</li>
          <li>Every change to a shift is recorded in your private audit log with the original values.</li>
        </ul>
      </Card>
      <p className="text-center text-[0.7rem] text-faint pb-2">WORKMATE 1.0</p>
    </div>
  );
}

function PaySettingsCard() {
  const w = useWork();
  const s = w.settings!;
  const [f, setF] = useState({
    hourly_rate: String(Number(s.hourly_rate)),
    currency: s.currency,
    time_zone: s.time_zone,
    pay_schedule: s.pay_schedule,
    period_anchor_date: s.period_anchor_date,
    custom_period_days: String(s.custom_period_days),
    pay_date_offset_days: String(s.pay_date_offset_days),
    week_start: String(s.week_start),
    tax_estimate_enabled: s.tax_estimate_enabled,
    tax_rate_percent: String(Number(s.tax_rate_percent)),
    fixed_deductions: String(Number(s.fixed_deductions)),
    overtime_enabled: s.overtime_enabled,
    ot_daily_threshold_hours: s.ot_daily_threshold_hours ? String(Number(s.ot_daily_threshold_hours)) : "",
    ot_weekly_threshold_hours: s.ot_weekly_threshold_hours ? String(Number(s.ot_weekly_threshold_hours)) : "",
    ot_multiplier: String(Number(s.ot_multiplier)),
    unpaid_breaks: s.unpaid_breaks,
    long_shift_alert_hours: String(Number(s.long_shift_alert_hours)),
    theme: s.theme,
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const tzList = useMemo(zones, []);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const detected = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";

  async function save() {
    setMsg(null);
    const errs: string[] = [];
    if (!isValidMoneyInput(f.hourly_rate)) errs.push("Hourly rate must be a number like 18.50 (up to 4 decimals).");
    if (!/^[A-Z]{3}$/.test(f.currency)) errs.push("Currency must be a 3-letter code.");
    if (!isValidTimeZone(f.time_zone)) errs.push("Choose a valid time zone.");
    if (f.tax_estimate_enabled && (!isValidMoneyInput(f.tax_rate_percent, 3) || Number(f.tax_rate_percent) > 100)) errs.push("Tax estimate must be between 0 and 100%.");
    if (f.tax_estimate_enabled && !isValidMoneyInput(f.fixed_deductions, 2)) errs.push("Fixed deductions must be an amount like 25.00.");
    if (f.overtime_enabled && !f.ot_daily_threshold_hours && !f.ot_weekly_threshold_hours) errs.push("Overtime needs a daily or weekly threshold.");
    if (f.ot_daily_threshold_hours && !(Number(f.ot_daily_threshold_hours) > 0 && Number(f.ot_daily_threshold_hours) <= 24)) errs.push("Daily threshold must be between 0 and 24 hours.");
    if (f.ot_weekly_threshold_hours && !(Number(f.ot_weekly_threshold_hours) > 0 && Number(f.ot_weekly_threshold_hours) <= 168)) errs.push("Weekly threshold must be between 0 and 168 hours.");
    if (!(Number(f.ot_multiplier) >= 1 && Number(f.ot_multiplier) <= 5)) errs.push("Overtime multiplier must be between 1 and 5.");
    const cpd = parseInt(f.custom_period_days, 10);
    if (f.pay_schedule === "custom" && !(cpd >= 1 && cpd <= 62)) errs.push("Custom period length must be 1–62 days.");
    const off = parseInt(f.pay_date_offset_days, 10);
    if (!(off >= 0 && off <= 60)) errs.push("Pay date offset must be 0–60 days.");
    const lsa = Number(f.long_shift_alert_hours);
    if (!(lsa >= 1 && lsa <= 48)) errs.push("Long-shift alert must be 1–48 hours.");
    if (errs.length) return setMsg({ ok: false, text: errs.join(" ") });
    const patch: Partial<PaySettings> = {
      hourly_rate: f.hourly_rate.trim(),
      currency: f.currency,
      time_zone: f.time_zone,
      pay_schedule: f.pay_schedule,
      period_anchor_date: f.period_anchor_date,
      custom_period_days: cpd || 14,
      pay_date_offset_days: off,
      week_start: parseInt(f.week_start, 10),
      tax_estimate_enabled: f.tax_estimate_enabled,
      tax_rate_percent: f.tax_rate_percent || "0",
      fixed_deductions: f.fixed_deductions || "0",
      overtime_enabled: f.overtime_enabled,
      ot_daily_threshold_hours: f.ot_daily_threshold_hours || null,
      ot_weekly_threshold_hours: f.ot_weekly_threshold_hours || null,
      ot_multiplier: f.ot_multiplier,
      unpaid_breaks: f.unpaid_breaks,
      long_shift_alert_hours: f.long_shift_alert_hours,
      theme: f.theme,
    };
    setBusy(true);
    try {
      const rateChanged = Number(patch.hourly_rate) !== Number(s.hourly_rate);
      await w.saveSettings(patch);
      setMsg({ ok: true, text: rateChanged ? `Saved. New shifts will use ${formatMoney(patch.hourly_rate!, patch.currency)}/hr. Past shifts${w.activeShift ? " and your current shift" : ""} keep their original rate.` : "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Pay settings">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Hourly rate">
            <input inputMode="decimal" className="input tnum !text-xl !font-bold" value={f.hourly_rate} onChange={(e) => set("hourly_rate", e.target.value)} />
          </Field>
          <Field label="Currency">
            <select className="input" value={f.currency} onChange={(e) => set("currency", e.target.value)}>
              {(CURRENCIES.includes(f.currency) ? CURRENCIES : [f.currency, ...CURRENCIES]).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <p className="text-xs text-muted -mt-2">Changing your rate applies to new shifts only. Each past shift keeps the rate it was recorded with.</p>
        <Field label="Time zone" hint={detected && detected !== f.time_zone ? <button className="text-live font-semibold" onClick={() => set("time_zone", detected)}>Use this phone&apos;s zone ({detected})</button> : "Used for days, weeks and pay periods."}>
          <select className="input" value={f.time_zone} onChange={(e) => set("time_zone", e.target.value)}>
            {(tzList.includes(f.time_zone) ? tzList : [f.time_zone, ...tzList]).map((z) => (
              <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pay schedule">
            <select className="input" value={f.pay_schedule} onChange={(e) => set("pay_schedule", e.target.value as PaySettings["pay_schedule"])}>
              <option value="weekly">Weekly</option>
              <option value="biweekly">Biweekly</option>
              <option value="semimonthly">Semi-monthly (1–15, 16–end)</option>
              <option value="custom">Custom length</option>
            </select>
          </Field>
          <Field label="Week starts on">
            <select className="input" value={f.week_start} onChange={(e) => set("week_start", e.target.value)}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i + 1}>{d}</option>
              ))}
            </select>
          </Field>
        </div>
        {f.pay_schedule !== "semimonthly" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="A pay period starts on" hint="Any past period start date.">
              <input type="date" className="input" value={f.period_anchor_date} onChange={(e) => set("period_anchor_date", e.target.value)} />
            </Field>
            {f.pay_schedule === "custom" && (
              <Field label="Period length (days)">
                <input inputMode="numeric" className="input tnum" value={f.custom_period_days} onChange={(e) => set("custom_period_days", e.target.value)} />
              </Field>
            )}
          </div>
        )}
        <Field label="Payday is this many days after a period ends">
          <input inputMode="numeric" className="input tnum" value={f.pay_date_offset_days} onChange={(e) => set("pay_date_offset_days", e.target.value)} />
        </Field>

        <div className="border-t border-line pt-3 space-y-3">
          <Toggle checked={f.tax_estimate_enabled} onChange={(v) => set("tax_estimate_enabled", v)} label="Estimate deductions" hint="For take-home estimates only. Not tax advice." />
          {f.tax_estimate_enabled && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Estimated % withheld">
                <input inputMode="decimal" className="input tnum" value={f.tax_rate_percent} onChange={(e) => set("tax_rate_percent", e.target.value)} />
              </Field>
              <Field label="Fixed per paycheck">
                <input inputMode="decimal" className="input tnum" value={f.fixed_deductions} onChange={(e) => set("fixed_deductions", e.target.value)} />
              </Field>
            </div>
          )}
        </div>

        <div className="border-t border-line pt-3 space-y-3">
          <Toggle checked={f.overtime_enabled} onChange={(v) => set("overtime_enabled", v)} label="Overtime" hint="Off by default. Set your employer's actual rules — nothing is assumed." />
          {f.overtime_enabled && (
            <div className="grid grid-cols-3 gap-2.5">
              <Field label="Daily over (h)">
                <input inputMode="decimal" className="input tnum" placeholder="none" value={f.ot_daily_threshold_hours} onChange={(e) => set("ot_daily_threshold_hours", e.target.value)} />
              </Field>
              <Field label="Weekly over (h)">
                <input inputMode="decimal" className="input tnum" placeholder="none" value={f.ot_weekly_threshold_hours} onChange={(e) => set("ot_weekly_threshold_hours", e.target.value)} />
              </Field>
              <Field label="Multiplier">
                <input inputMode="decimal" className="input tnum" value={f.ot_multiplier} onChange={(e) => set("ot_multiplier", e.target.value)} />
              </Field>
            </div>
          )}
        </div>

        <div className="border-t border-line pt-3 space-y-3">
          <Toggle checked={f.unpaid_breaks} onChange={(v) => set("unpaid_breaks", v)} label="Unpaid breaks" hint="Off: breaks are paid and you don't need to record them. On: a Start/End break button appears and break time is subtracted." />
          <Field label="Long-shift alert after (hours)" hint="Shows a 'Forgot to clock out?' warning in the app.">
            <input inputMode="decimal" className="input tnum" value={f.long_shift_alert_hours} onChange={(e) => set("long_shift_alert_hours", e.target.value)} />
          </Field>
          <div>
            <span className="block text-sm font-semibold mb-1.5">Appearance</span>
            <div className="grid grid-cols-2 gap-2">
              {(["dark", "light"] as const).map((t) => (
                <button key={t} className="chip !py-2.5 capitalize" data-on={f.theme === t} onClick={() => set("theme", t)}>{t}</button>
              ))}
            </div>
          </div>
        </div>

        {msg && <Banner tone={msg.ok ? "ok" : "danger"} icon={msg.ok ? "check" : "alert"}>{msg.text}</Banner>}
        <button className="btn btn-primary w-full" disabled={busy} onClick={save}>{busy ? <Spinner /> : "Save settings"}</button>
      </div>
    </Card>
  );
}

function ProfileCard() {
  const w = useWork();
  const [name, setName] = useState(w.profile?.display_name ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Card title="Profile">
      <div className="space-y-3">
        <Field label="Name">
          <div className="flex gap-2">
            <input className="input" aria-label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            <button
              className="btn btn-ghost"
              disabled={!name.trim() || name.trim() === w.profile?.display_name}
              onClick={async () => {
                try {
                  await w.saveProfileName(name.trim());
                  setMsg("Saved.");
                } catch (e) {
                  setMsg((e as Error).message);
                }
              }}
            >
              Save
            </button>
          </div>
        </Field>
        <div className="text-sm text-muted">Signed in with Face ID{w.profile?.is_owner ? " · owner" : ""}</div>
        {msg && <div className="text-xs text-muted">{msg}</div>}
      </div>
    </Card>
  );
}

function InviteCard() {
  const sb = useSupabase();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [state, setState] = useState<{ used: boolean; pending: { id: string; expires_at: string } | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    const { data } = await sb.from("invitations").select("id, expires_at, used_at, revoked_at").order("created_at", { ascending: false });
    const rows = (data ?? []) as { id: string; expires_at: string; used_at: string | null; revoked_at: string | null }[];
    setState({ used: rows.some((r) => r.used_at), pending: rows.find((r) => !r.used_at && !r.revoked_at && new Date(r.expires_at) > new Date()) ?? null });
  }
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/invites", { method: "POST" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setLink(j);
      refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join me on WORKMATE", text: "Your private WORKMATE invite (single use):", url: link.url });
        return;
      } catch {}
    }
    await navigator.clipboard.writeText(link.url);
    setCopied(true);
  }

  return (
    <Card title="Invite your buddy">
      {state?.used ? (
        <div className="text-sm text-muted">Your invitation has been used. WORKMATE now has its two accounts. Each account is fully private.</div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">Create a one-time link for the second person. It works once, expires in 72 hours, and gives them their own private account — they can&apos;t see your data and you can&apos;t see theirs.</p>
          {state?.pending && !link && (
            <div className="text-xs text-muted">An unused invite exists (expires {DateTime.fromISO(state.pending.expires_at).toFormat("LLL d, h:mm a")}). For security the link is shown only once — create a new one if you lost it (the old one stops working).</div>
          )}
          {link && (
            <div className="card-2 p-3 space-y-2">
              <div className="text-xs break-all font-mono">{link.url}</div>
              <div className="text-xs text-muted">Expires {DateTime.fromISO(link.expiresAt).toFormat("LLL d, h:mm a")}. Send it privately (e.g. a text message).</div>
              <button className="btn btn-primary w-full" onClick={share}>
                <Icon name="share" size={18} /> {copied ? "Copied!" : "Share link"}
              </button>
            </div>
          )}
          {err && <Banner tone="danger" icon="alert">{err}</Banner>}
          <button className="btn btn-ghost w-full" disabled={busy} onClick={create}>
            {busy ? <Spinner /> : link || state?.pending ? "Create a new link (cancels the old one)" : "Create invitation link"}
          </button>
        </div>
      )}
    </Card>
  );
}

function SecurityCard() {
  const sb = useSupabase();
  const [keys, setKeys] = useState<{ id: string; device_name: string; created_at: string; last_used_at: string | null }[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    sb.rpc("list_passkeys").then(({ data }) => setKeys((data as typeof keys) ?? []));
  }, [sb]);
  useEffect(load, [load]);

  async function addPasskey() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await fetch("/api/passkey/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "options" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      const response = await startRegistration({ optionsJSON: j.options });
      const v = await fetch("/api/passkey/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "verify", challengeId: j.challengeId, response }) });
      const vj = await v.json();
      if (!v.ok) throw new Error(vj.error);
      setMsg({ ok: true, text: "Passkey added." });
      load();
    } catch (e) {
      const err = e as Error;
      setMsg({ ok: false, text: err.name === "InvalidStateError" ? "This device already has a WORKMATE passkey." : err.name === "NotAllowedError" ? "Cancelled." : err.message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this passkey? That device will no longer be able to sign in.")) return;
    const { error } = await sb.rpc("delete_passkey", { p_id: id });
    if (error) setMsg({ ok: false, text: error.message.includes("LAST_PASSKEY") ? "You can't remove your only passkey." : error.message });
    load();
  }

  async function signOut(scope: "local" | "global") {
    await sb.auth.signOut({ scope });
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith("wm-pending-punch:")) localStorage.removeItem(k);
    } catch {}
    window.location.href = "/login";
  }

  return (
    <Card title="Sign-in & security">
      <div className="space-y-4">
        <div>
          <div className="text-sm font-semibold">Face ID passkeys</div>
          <p className="text-xs text-muted mt-0.5">No passwords. Your passkey is saved in iCloud Keychain, so a new iPhone on the same Apple ID can sign in too. Add one here for any other device you use.</p>
          <div className="mt-2 space-y-2">
            {keys === null ? <Spinner /> : keys.map((k) => (
              <div key={k.id} className="flex items-center justify-between rounded-xl bg-[var(--card-2)] px-3 py-2 text-sm">
                <span>
                  <span className="font-semibold">{k.device_name}</span>
                  <span className="block text-xs text-muted">Added {DateTime.fromISO(k.created_at).toLocaleString(DateTime.DATE_MED)}{k.last_used_at ? ` · last used ${DateTime.fromISO(k.last_used_at).toRelative()}` : ""}</span>
                </span>
                {keys.length > 1 && <button className="p-2 text-muted" aria-label={`Remove ${k.device_name} passkey`} onClick={() => remove(k.id)}><Icon name="trash" size={18} /></button>}
              </div>
            ))}
          </div>
          <button className="btn btn-ghost w-full mt-2" disabled={busy} onClick={addPasskey}><Icon name="lock" size={18} /> Add a passkey on this device</button>
        </div>
        {msg && <Banner tone={msg.ok ? "ok" : "danger"} icon={msg.ok ? "check" : "alert"}>{msg.text}</Banner>}
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-ghost" onClick={() => signOut("local")}>Sign out</button>
          <button className="btn btn-ghost" onClick={() => confirm("Sign out on all your devices?") && signOut("global")}>Sign out everywhere</button>
        </div>
      </div>
    </Card>
  );
}

function BackupCard() {
  const sb = useSupabase();
  const w = useWork();
  const [busy, setBusy] = useState(false);
  async function json() {
    setBusy(true);
    try {
      const [audit, rates] = await Promise.all([sb.from("audit_log").select("*").order("created_at"), sb.from("rate_history").select("*").order("effective_at")]);
      const data = {
        exported_at: new Date().toISOString(),
        app: "WORKMATE 1.0",
        profile: w.profile,
        settings: w.settings,
        shifts: w.shifts,
        pay_periods: w.periods,
        paychecks: w.paychecks,
        rate_history: rates.data ?? [],
        audit_log: audit.data ?? [],
      };
      downloadBlob(JSON.stringify(data, null, 2), `workmate-backup-${DateTime.now().toISODate()}.json`, "application/json");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title="Backup & export">
      <p className="text-sm text-muted mb-3">Download a copy of all your own records. Keep it somewhere private (e.g. Files → iCloud Drive).</p>
      <div className="grid grid-cols-2 gap-2">
        <button className="btn btn-ghost" onClick={() => downloadBlob(shiftsToCsv(w.shifts, w.settings!.time_zone, Date.now()), `workmate-all-shifts-${DateTime.now().toISODate()}.csv`, "text/csv;charset=utf-8")}>
          <Icon name="download" size={18} /> All shifts CSV
        </button>
        <button className="btn btn-ghost" disabled={busy} onClick={json}>
          {busy ? <Spinner /> : <Icon name="download" size={18} />} Full backup
        </button>
      </div>
    </Card>
  );
}

function InstallCard() {
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    setStandalone(window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
  }, []);
  return (
    <Card title="Install on iPhone">
      {standalone ? (
        <div className="text-sm text-live flex items-center gap-2"><Icon name="check" size={18} /> Installed — you&apos;re using the home-screen app.</div>
      ) : (
        <ol className="text-sm space-y-1.5 list-decimal pl-5">
          <li>Open this site in <b>Safari</b>.</li>
          <li>Tap the <b>Share</b> button <Icon name="share" size={14} className="inline" />.</li>
          <li>Choose <b>Add to Home Screen</b>.</li>
          <li>Tap <b>Add</b>. Open WORKMATE from your home screen.</li>
        </ol>
      )}
      <p className="text-xs text-muted mt-3">
        Reminders: WORKMATE shows in-app alerts (long shift / forgot to clock out, new pay period, weekly summary). It does not send push notifications while closed.
      </p>
    </Card>
  );
}
