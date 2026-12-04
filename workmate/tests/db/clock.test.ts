// Time clock integrity: server timestamps, idempotency, duplicate and
// simultaneous requests, breaks, rate snapshots, manual edits and audit.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { freshDatabase, createUser, asUser, expectError, rid, type Pool } from "./helpers";

let pool: Pool;
let U: { id: string };
let V: { id: string };

beforeAll(async () => {
  ({ pool } = await freshDatabase("wm_clock"));
  U = await createUser(pool, "owner", { name: "Una" });
  V = await createUser(pool, "selftest", { name: "Vic" });
  await asUser(pool, U.id, (q) => q("update public.pay_settings set hourly_rate = 17.25"));
});
afterAll(async () => {
  await pool?.end();
});

const call = (uid: string, sql: string, params: unknown[] = []) => asUser(pool, uid, (q) => q(sql, params)).then((r) => r.rows[0]);

describe("clock in / clock out", () => {
  it("clock-in uses the database clock and snapshots the hourly rate", async () => {
    const before = Date.now();
    const { j } = await call(U.id, "select public.clock_in($1) j", [rid()]);
    expect(j.ended_at).toBeNull();
    expect(j.hourly_rate).toBe(17.25);
    expect(j.currency).toBe("USD");
    const started = new Date(j.started_at).getTime();
    expect(Math.abs(started - before)).toBeLessThan(5000);
    expect(started % 1000).toBe(0); // whole seconds
  });

  it("a second clock-in while active is rejected", async () => {
    await expectError(call(U.id, "select public.clock_in($1)", [rid()]), /ALREADY_CLOCKED_IN/);
  });

  it("changing the hourly rate does not change the active shift's rate", async () => {
    await call(U.id, "update public.pay_settings set hourly_rate = 30");
    const s = await call(U.id, "select hourly_rate from public.shifts where ended_at is null");
    expect(s.hourly_rate).toBe("17.2500");
  });

  it("clock-out completes the shift with server-calculated totals", async () => {
    // Move the start back 2h 30m 15s to get a meaningful duration (as superuser, test-only).
    await pool.query("update public.shifts set started_at = started_at - interval '2 hours 30 minutes 15 seconds' where user_id = $1 and ended_at is null", [U.id]);
    const req = rid();
    const { j } = await call(U.id, "select public.clock_out($1) j", [req]);
    const total = (new Date(j.ended_at).getTime() - new Date(j.started_at).getTime()) / 1000;
    expect(total).toBeGreaterThanOrEqual(9015);
    expect(j.paid_seconds).toBe(total);
    expect(j.break_seconds).toBe(0);
    // gross = paid_seconds * 17.25 / 3600, kept to 6 decimals
    expect(Number(j.gross_earnings)).toBeCloseTo((total * 17.25) / 3600, 6);
    // Replaying the same request returns the same completed shift, flagged as a replay.
    const again = await call(U.id, "select public.clock_out($1) j", [req]);
    expect(again.j.id).toBe(j.id);
    expect(again.j.replayed).toBe(true);
    // A new clock-out request with no active shift is rejected.
    await expectError(call(U.id, "select public.clock_out($1)", [rid()]), /NOT_CLOCKED_IN/);
  });

  it("replaying a clock-in request returns the original shift instead of creating another", async () => {
    await call(U.id, "update public.pay_settings set hourly_rate = 17.25");
    const req = rid();
    const first = await call(U.id, "select public.clock_in($1) j", [req]);
    const second = await call(U.id, "select public.clock_in($1) j", [req]);
    expect(second.j.id).toBe(first.j.id);
    expect(second.j.replayed).toBe(true);
    const n = await call(U.id, "select count(*)::int n from public.shifts where ended_at is null");
    expect(n.n).toBe(1);
    await call(U.id, "select public.clock_out($1)", [rid()]);
  });

  it("simultaneous clock-ins from two devices create exactly one active shift", async () => {
    await pool.query("delete from public.shifts where user_id = $1", [U.id]);
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => call(U.id, "select public.clock_in($1) j", [rid()])));
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(9);
    for (const f of failed) expect(String(f.reason.message)).toMatch(/ALREADY_CLOCKED_IN/);
    const n = await call(U.id, "select count(*)::int n from public.shifts");
    expect(n.n).toBe(1);
  });

  it("simultaneous clock-outs complete the shift exactly once", async () => {
    await pool.query("update public.shifts set started_at = started_at - interval '1 hour' where user_id = $1", [U.id]);
    const active = await call(U.id, "select id from public.shifts where ended_at is null");
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => call(U.id, "select public.clock_out($1) j", [rid()])));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const audits = await call(U.id, "select count(*)::int n from public.audit_log where action = 'clock_out' and entity_id = $1", [active.id]);
    expect(audits.n).toBe(1);
  });

  it("the same request id retried concurrently is safe", async () => {
    const req = rid();
    const results = await Promise.all(Array.from({ length: 5 }, () => call(U.id, "select public.clock_in($1) j", [req])));
    expect(new Set(results.map((r) => r.j.id)).size).toBe(1);
    await call(U.id, "select public.clock_out($1)", [rid()]);
  });

  it("one user's active shift does not block the other user", async () => {
    // Clock out and straight back in within the same second must not collide.
    await call(U.id, "select public.clock_in($1)", [rid()]);
    const v = await call(V.id, "select public.clock_in($1) j", [rid()]);
    expect(v.j.user_id).toBe(V.id);
    await call(V.id, "select public.clock_out($1)", [rid()]);
    await call(U.id, "select public.clock_out($1)", [rid()]);
  });
});

describe("breaks", () => {
  it("breaks are paid by default and are not deducted", async () => {
    await pool.query("delete from public.shifts where user_id = $1", [U.id]);
    await call(U.id, "select public.clock_in($1)", [rid()]);
    await call(U.id, "select public.start_break($1)", [rid()]);
    await expectError(call(U.id, "select public.start_break($1)", [rid()]), /ALREADY_ON_BREAK/);
    // Backdate: shift began 3h ago, break 1h ago for 30 min.
    await pool.query("update public.breaks set started_at = date_trunc('second', now()) - interval '1 hour' where user_id = $1", [U.id]);
    await pool.query("update public.shifts set started_at = date_trunc('second', now()) - interval '3 hours' where user_id = $1", [U.id]);
    const endReq = rid();
    await call(U.id, "select public.end_break($1)", [endReq]);
    const replay = await call(U.id, "select public.end_break($1) j", [endReq]);
    expect(replay.j.replayed).toBe(true);
    await expectError(call(U.id, "select public.end_break($1)", [rid()]), /NOT_ON_BREAK/);
    const { j } = await call(U.id, "select public.clock_out($1) j", [rid()]);
    expect(j.breaks).toHaveLength(1);
    expect(j.breaks[0].is_paid).toBe(true);
    expect(j.break_seconds).toBe(0);
  });

  it("unpaid breaks are deducted from paid time", async () => {
    await call(U.id, "update public.pay_settings set unpaid_breaks = true");
    const { j } = await call(U.id, `select public.create_manual_shift($1, '2026-11-02T09:00:00Z', '2026-11-02T17:30:00Z', null, 'manual day',
      '[{"started_at":"2026-11-02T12:00:00Z","ended_at":"2026-11-02T12:30:00Z","is_paid":false}]'::jsonb) j`, [rid()]);
    expect(j.paid_seconds).toBe(8 * 3600);
    expect(j.break_seconds).toBe(1800);
    expect(Number(j.gross_earnings)).toBe(138); // 8h × $17.25
  });

  it("an open unpaid break is closed and deducted at clock-out", async () => {
    await pool.query("delete from public.shifts where user_id = $1 and started_at > now() - interval '1 day'", [U.id]);
    await call(U.id, "select public.clock_in($1)", [rid()]);
    await call(U.id, "select public.start_break($1)", [rid()]);
    await pool.query("update public.breaks set started_at = date_trunc('second', now()) - interval '10 minutes' where user_id = $1 and ended_at is null", [U.id]);
    await pool.query("update public.shifts set started_at = date_trunc('second', now()) - interval '1 hour' where user_id = $1 and ended_at is null", [U.id]);
    const { j } = await call(U.id, "select public.clock_out($1) j", [rid()]);
    expect(j.breaks[0].is_paid).toBe(false);
    expect(j.breaks[0].ended_at).toBe(j.ended_at);
    expect(j.break_seconds).toBeGreaterThanOrEqual(600);
    expect(j.paid_seconds + j.break_seconds).toBe((new Date(j.ended_at).getTime() - new Date(j.started_at).getTime()) / 1000);
    await call(U.id, "update public.pay_settings set unpaid_breaks = false");
  });

  it("overlapping or out-of-shift breaks are rejected", async () => {
    await expectError(call(U.id, `select public.create_manual_shift($1, '2026-11-03T09:00:00Z', '2026-11-03T17:00:00Z', null, null,
      '[{"started_at":"2026-11-03T12:00:00Z","ended_at":"2026-11-03T12:30:00Z"},{"started_at":"2026-11-03T12:15:00Z","ended_at":"2026-11-03T12:45:00Z"}]'::jsonb)`, [rid()]), /OVERLAPPING_BREAKS/);
    await expectError(call(U.id, `select public.create_manual_shift($1, '2026-11-03T09:00:00Z', '2026-11-03T17:00:00Z', null, null,
      '[{"started_at":"2026-11-03T08:00:00Z","ended_at":"2026-11-03T09:30:00Z"}]'::jsonb)`, [rid()]), /BREAK_OUTSIDE_SHIFT/);
    // Failed attempts left nothing behind.
    const n = await call(U.id, "select count(*)::int n from public.shifts where started_at = '2026-11-03T09:00:00Z'");
    expect(n.n).toBe(0);
  });
});

describe("manual entries, edits and the audit trail", () => {
  let id: string;

  it("adds a missing shift that crosses midnight", async () => {
    const { j } = await call(U.id, "select public.create_manual_shift($1, '2026-11-05T22:00:00-05:00', '2026-11-06T06:15:00-05:00', 20, 'night') j", [rid()]);
    id = j.id;
    expect(j.paid_seconds).toBe(8 * 3600 + 15 * 60);
    expect(Number(j.gross_earnings)).toBe(165); // 8.25h × $20
    expect(j.source).toBe("manual");
  });

  it("rejects overlapping shifts and names the conflict", async () => {
    const msg = await expectError(call(U.id, "select public.create_manual_shift($1, '2026-11-06T05:00:00-05:00', '2026-11-06T09:00:00-05:00')", [rid()]), /OVERLAPPING_SHIFT/);
    expect(msg).toMatch(/OVERLAPPING_SHIFT/);
  });

  it("rejects future shifts and invalid times", async () => {
    await expectError(call(U.id, "select public.create_manual_shift($1, now() + interval '1 day', now() + interval '1 day 2 hours')", [rid()]), /FUTURE_SHIFT/);
    await expectError(call(U.id, "select public.create_manual_shift($1, '2026-11-07T10:00:00Z', '2026-11-07T09:00:00Z')", [rid()]), /INVALID_TIMES/);
  });

  it("edits require the current version, recompute totals and keep the original in the audit log", async () => {
    const v1 = await call(U.id, "select version from public.shifts where id = $1", [id]);
    const { j } = await call(U.id, "select public.update_shift($1, $2, '2026-11-05T22:00:00-05:00', '2026-11-06T06:00:00-05:00', 22.5, 'fixed end', null, 'left early') j", [id, v1.version]);
    expect(j.version).toBe(v1.version + 1);
    expect(j.is_edited).toBe(true);
    expect(Number(j.gross_earnings)).toBe(180); // 8h × 22.50
    // A stale screen (old version) cannot overwrite the newer record.
    await expectError(call(U.id, "select public.update_shift($1, $2, '2026-11-05T22:00:00-05:00', '2026-11-06T07:00:00-05:00', 1, 'stale')", [id, v1.version]), /STALE_VERSION/);
    const audit = await call(U.id, "select * from public.audit_log where entity_id = $1 and action = 'update'", [id]);
    expect(audit.old_values.hourly_rate).toBe(20);
    expect(audit.old_values.notes).toBe("night");
    expect(audit.new_values.hourly_rate).toBe(22.5);
    expect(audit.reason).toBe("left early");
  });

  it("deletes keep a full copy of the deleted record in the audit log", async () => {
    const v = await call(U.id, "select version from public.shifts where id = $1", [id]);
    await call(U.id, "select public.delete_shift($1, $2, 'duplicate')", [id, v.version]);
    const gone = await call(U.id, "select count(*)::int n from public.shifts where id = $1", [id]);
    expect(gone.n).toBe(0);
    const audit = await call(U.id, "select * from public.audit_log where entity_id = $1 and action = 'delete'", [id]);
    expect(audit.old_values.id).toBe(id);
    expect(Number(audit.old_values.gross_earnings)).toBe(180);
    expect(audit.new_values).toBeNull();
  });

  it("historical shifts keep their own rates after the pay rate changes", async () => {
    await call(U.id, "update public.pay_settings set hourly_rate = 25");
    const old = await call(U.id, "select hourly_rate from public.shifts where started_at = '2026-11-02T09:00:00Z'");
    expect(old.hourly_rate).toBe("17.2500");
    const hist = await asUser(pool, U.id, (q) => q("select hourly_rate from public.rate_history order by effective_at"));
    expect(hist.rows.map((r) => r.hourly_rate)).toContain("25.0000");
  });

  it("an active shift's start can be corrected but it cannot be ended by editing", async () => {
    await pool.query("delete from public.shifts where user_id = $1 and started_at > now() - interval '1 day'", [U.id]);
    const { j } = await call(U.id, "select public.clock_in($1) j", [rid()]);
    await expectError(call(U.id, "select public.update_shift($1, $2, $3, now(), 25, null)", [j.id, j.version, j.started_at]), /USE_CLOCK_OUT/);
    const fixed = await call(U.id, "select public.update_shift($1, $2, $3::timestamptz - interval '15 minutes', null, 25, 'forgot to clock in') j", [j.id, j.version, j.started_at]);
    expect(new Date(fixed.j.started_at).getTime()).toBe(new Date(j.started_at).getTime() - 15 * 60 * 1000);
    expect(fixed.j.ended_at).toBeNull();
    await call(U.id, "select public.clock_out($1)", [rid()]);
  });

  it("settings reject an invalid time zone", async () => {
    await expectError(call(U.id, "update public.pay_settings set time_zone = 'Mars/Olympus'"), /INVALID_TIME_ZONE/);
    await call(U.id, "update public.pay_settings set time_zone = 'America/Los_Angeles'");
  });
});
