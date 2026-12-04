"use client";
import { useState } from "react";
import { DateTime } from "luxon";
import { useSupabase } from "./ConfigProvider";
import { useWork } from "./WorkData";
import { Banner, Field, Icon, Spinner, Toggle } from "./ui";
import { friendlyError } from "@/lib/errors";
import { isValidMoneyInput, formatHM, formatMoney, payFor } from "@/lib/money";
import { shiftPaidSeconds } from "@/lib/engine";
import type { Shift } from "@/lib/types";

const toLocalInput = (iso: string, tz: string) => DateTime.fromISO(iso, { zone: tz }).toFormat("yyyy-LL-dd'T'HH:mm");
const fromLocalInput = (v: string, tz: string) => {
  const dt = DateTime.fromISO(v, { zone: tz });
  return dt.isValid ? dt.toUTC().toISO()! : null;
};

interface BreakDraft {
  start: string;
  end: string;
  paid: boolean;
}

/** Add a missing shift (no `shift`) or edit an existing one. */
export function ShiftEditor({ shift, onDone }: { shift?: Shift; onDone: (msg: string) => void }) {
  const sb = useSupabase();
  const w = useWork();
  const s = w.settings!;
  const tz = s.time_zone;
  const isActive = !!shift && !shift.ended_at;
  const nowLocal = DateTime.now().setZone(tz).startOf("minute");
  const [start, setStart] = useState(shift ? toLocalInput(shift.started_at, tz) : nowLocal.minus({ hours: 8 }).toFormat("yyyy-LL-dd'T'HH:mm"));
  const [end, setEnd] = useState(shift?.ended_at ? toLocalInput(shift.ended_at, tz) : isActive ? "" : nowLocal.toFormat("yyyy-LL-dd'T'HH:mm"));
  const [rate, setRate] = useState(shift ? String(Number(shift.hourly_rate)) : String(Number(s.hourly_rate)));
  const [notes, setNotes] = useState(shift?.notes ?? "");
  const [reason, setReason] = useState("");
  const [breaks, setBreaks] = useState<BreakDraft[]>(
    (shift?.breaks ?? []).filter((b) => b.ended_at).map((b) => ({ start: toLocalInput(b.started_at, tz), end: toLocalInput(b.ended_at!, tz), paid: b.is_paid })),
  );
  const hasOpenBreak = !!shift?.breaks?.some((b) => !b.ended_at);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Live preview of the result (server recalculates authoritatively on save).
  const startIso = fromLocalInput(start, tz);
  const endIso = end ? fromLocalInput(end, tz) : null;
  let preview: string | null = null;
  if (startIso && endIso && isValidMoneyInput(rate)) {
    const draft = {
      started_at: startIso,
      ended_at: endIso,
      breaks: breaks.map((b, i) => ({ id: String(i), shift_id: "", started_at: fromLocalInput(b.start, tz) ?? startIso, ended_at: fromLocalInput(b.end, tz), is_paid: b.paid })),
    } as unknown as Shift;
    const secs = shiftPaidSeconds(draft, Date.now());
    if (new Date(endIso) > new Date(startIso)) preview = `${formatHM(secs)} paid · ${formatMoney(payFor(secs, rate), s.currency)} at ${formatMoney(rate, s.currency)}/hr`;
  }

  async function save() {
    setErr(null);
    if (!startIso) return setErr("Enter a valid start time.");
    if (!isActive && !endIso) return setErr("Enter a valid end time.");
    if (!isValidMoneyInput(rate)) return setErr("Enter a valid hourly rate (up to 4 decimals).");
    const breakJson = breaks.map((b) => ({ started_at: fromLocalInput(b.start, tz), ended_at: fromLocalInput(b.end, tz), is_paid: b.paid }));
    if (breakJson.some((b) => !b.started_at || !b.ended_at)) return setErr("Each break needs a valid start and end.");
    setSaving(true);
    try {
      if (!shift) {
        const { error } = await sb.rpc("create_manual_shift", {
          p_request_id: crypto.randomUUID(),
          p_started_at: startIso,
          p_ended_at: endIso,
          p_hourly_rate: rate.trim(),
          p_notes: notes,
          p_breaks: breakJson,
        });
        if (error) throw error;
        await w.reload();
        onDone("Shift added.");
      } else {
        const { error } = await sb.rpc("update_shift", {
          p_shift_id: shift.id,
          p_expected_version: shift.version,
          p_started_at: startIso,
          p_ended_at: isActive ? null : endIso,
          p_hourly_rate: rate.trim(),
          p_notes: notes,
          p_breaks: isActive || hasOpenBreak ? null : breakJson,
          p_reason: reason.trim() || null,
        });
        if (error) throw error;
        await w.reload();
        onDone("Shift updated. The original values are kept in its change history.");
      }
    } catch (e) {
      const m = friendlyError(e);
      if (/changed on another device/.test(m)) await w.reload();
      setErr(m);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3.5">
      {isActive && <Banner tone="info" icon="clock">This shift is still running. You can correct its start time, rate or note. Use Clock Out to end it.</Banner>}
      <div className="grid grid-cols-1 gap-3">
        <Field label={`Start (${tz.replace(/_/g, " ")})`}>
          <input type="datetime-local" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        {!isActive && (
          <Field label="End">
            <input type="datetime-local" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        )}
      </div>
      <Field label={`Hourly rate (${s.currency})`} hint={shift ? "The rate recorded for this shift. Changing it here does not change your current rate." : "Defaults to your current rate."}>
        <input inputMode="decimal" className="input tnum" value={rate} onChange={(e) => setRate(e.target.value)} />
      </Field>

      {!isActive && !hasOpenBreak && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">Breaks</span>
            <button type="button" className="text-sm font-semibold text-live flex items-center gap-1" onClick={() => setBreaks((b) => [...b, { start: start, end: start, paid: !s.unpaid_breaks }])}>
              <Icon name="plus" size={16} /> Add break
            </button>
          </div>
          {breaks.length === 0 && <div className="text-xs text-muted">No breaks recorded.</div>}
          {breaks.map((b, i) => (
            <div key={i} className="card-2 p-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input type="datetime-local" className="input !text-sm !py-2" value={b.start} onChange={(e) => setBreaks((all) => all.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} aria-label="Break start" />
                <input type="datetime-local" className="input !text-sm !py-2" value={b.end} onChange={(e) => setBreaks((all) => all.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} aria-label="Break end" />
              </div>
              <div className="flex items-center justify-between">
                <div className="w-44">
                  <Toggle checked={b.paid} onChange={(v) => setBreaks((all) => all.map((x, j) => (j === i ? { ...x, paid: v } : x)))} label={b.paid ? "Paid break" : "Unpaid break"} />
                </div>
                <button type="button" className="text-danger text-sm flex items-center gap-1" onClick={() => setBreaks((all) => all.filter((_, j) => j !== i))}>
                  <Icon name="trash" size={16} /> Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Field label="Notes">
        <textarea className="input min-h-20" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {shift && (
        <Field label="Reason for change (optional)" hint="Saved in the change history with the original values.">
          <input className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      {preview && <div className="card-2 p-3 text-sm tnum">{preview}</div>}
      {err && <Banner tone="danger" icon="alert">{err}</Banner>}
      <button className="btn btn-primary w-full" disabled={saving} onClick={save}>
        {saving ? <Spinner /> : shift ? "Save changes" : "Add shift"}
      </button>
    </div>
  );
}
