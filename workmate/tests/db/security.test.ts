// Database security tests: closed registration, invitations, and strict
// per-user isolation enforced by Row Level Security and function checks.
// Runs against a real PostgreSQL 16 with a Supabase-compatible auth emulation.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { freshDatabase, createUser, asUser, asService, expectError, rid, type Pool } from "./helpers";

let pool: Pool;
let A: { id: string; email: string };
let B: { id: string; email: string };
let aShift: string;
let bShift: string;
let bPeriod: string;
let bPaycheck: string;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

beforeAll(async () => {
  ({ pool } = await freshDatabase("wm_security"));
});
afterAll(async () => {
  await pool?.end();
});

describe("closed registration", () => {
  it("rejects a direct sign-up that the server did not authorize", async () => {
    await expectError(pool.query("insert into auth.users (email) values ('intruder@example.test')"), /REGISTRATION_CLOSED/);
  });

  it("anon and authenticated users cannot authorize sign-ups themselves", async () => {
    await expectError(asUser(pool, null, (q) => q("select public.wm_prepare_registration('x@example.test','owner',null)")), /permission denied/);
    await expectError(asUser(pool, null, (q) => q("select public.wm_setup_status()")), /permission denied/);
  });

  it("creates exactly one owner", async () => {
    A = await createUser(pool, "owner", { name: "Alex" });
    await expectError(createUser(pool, "owner"), /OWNER_ALREADY_EXISTS/);
    const st = await asService(pool, (q) => q("select public.wm_setup_status() s"));
    expect(st.rows[0].s).toMatchObject({ owner_exists: true, users: 1, max_users: 2 });
  });

  it("only the owner can create invitations, and only hashes are accepted", async () => {
    const token = randomBytes(32).toString("base64url");
    const inv = await asUser(pool, A.id, (q) => q("select * from public.create_invitation($1, 72)", [sha(token)]));
    expect(inv.rows[0].used_at).toBeNull();
    await expectError(asUser(pool, A.id, (q) => q("select public.create_invitation('not-a-hash', 72)")), /check constraint|violates/);
    // Invalid / unknown token is rejected.
    await expectError(createUser(pool, "invite", { token: sha("wrong") }), /INVITATION_INVALID/);
    // Valid token works once.
    B = await createUser(pool, "invite", { token: sha(token), name: "Blake" });
    await expectError(createUser(pool, "invite", { token: sha(token) }), /INVITATION_INVALID|USER_LIMIT_REACHED/);
    // The invited user is not an owner and cannot invite.
    await expectError(asUser(pool, B.id, (q) => q("select public.create_invitation($1, 72)", [sha("x")])), /ONLY_OWNER_CAN_INVITE/);
  });

  it("enforces the two-person limit", async () => {
    await expectError(asUser(pool, A.id, (q) => q("select public.create_invitation($1, 72)", [sha("third")])), /USER_LIMIT_REACHED/);
  });

  it("expired invitations cannot be used", async () => {
    // Simulate an expired, unused invitation directly in the table.
    const h = sha("expired-token");
    await pool.query("insert into public.invitations (created_by, token_hash, expires_at) values ($1, $2, now() - interval '1 minute')", [A.id, h]);
    await expectError(createUser(pool, "invite", { token: h }), /INVITATION_INVALID/);
    const ok = await asService(pool, (q) => q("select public.wm_check_invitation($1) ok", [h]));
    expect(ok.rows[0].ok).toBe(false);
  });

  it("each account gets its own profile and settings", async () => {
    const a = await asUser(pool, A.id, (q) => q("select * from public.profiles"));
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({ id: A.id, display_name: "Alex", is_owner: true });
    const b = await asUser(pool, B.id, (q) => q("select * from public.pay_settings"));
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0].user_id).toBe(B.id);
  });
});

describe("financial privacy between users (the privacy test)", () => {
  beforeAll(async () => {
    await asUser(pool, A.id, (q) => q("update public.pay_settings set hourly_rate = 21.50"));
    await asUser(pool, B.id, (q) => q("update public.pay_settings set hourly_rate = 33.25"));
    // 1. User A creates a shift. 2. User B creates a shift.
    aShift = (await asUser(pool, A.id, (q) => q("select public.create_manual_shift($1, now() - interval '5 hours', now() - interval '1 hour') j", [rid()]))).rows[0].j.id;
    bShift = (await asUser(pool, B.id, (q) => q("select public.create_manual_shift($1, now() - interval '6 hours', now() - interval '2 hours') j", [rid()]))).rows[0].j.id;
    bPeriod = (await asUser(pool, B.id, (q) => q("insert into public.pay_periods (user_id, start_date, end_date) values ($1, '2026-11-01', '2026-11-14') returning id", [B.id]))).rows[0].id;
    bPaycheck = (await asUser(pool, B.id, (q) => q("insert into public.paychecks (user_id, pay_period_id, status, actual_net) values ($1, $2, 'received', 900) returning id", [B.id, bPeriod]))).rows[0].id;
  });

  it("3/4. each user sees only their own shifts", async () => {
    const a = await asUser(pool, A.id, (q) => q("select id, user_id from public.shifts"));
    expect(a.rows.map((r) => r.id)).toEqual([aShift]);
    const b = await asUser(pool, B.id, (q) => q("select id, user_id from public.shifts"));
    expect(b.rows.map((r) => r.id)).toEqual([bShift]);
  });

  it("5/6. direct requests for the other user's records return nothing", async () => {
    for (const [me, otherShift, otherUser] of [[A.id, bShift, B.id], [B.id, aShift, A.id]] as const) {
      const r = await asUser(pool, me, async (q) => ({
        shift: (await q("select * from public.shifts where id = $1", [otherShift])).rowCount,
        byUser: (await q("select * from public.shifts where user_id = $1", [otherUser])).rowCount,
        settings: (await q("select * from public.pay_settings where user_id = $1", [otherUser])).rowCount,
        profile: (await q("select * from public.profiles where id = $1", [otherUser])).rowCount,
        rates: (await q("select * from public.rate_history where user_id = $1", [otherUser])).rowCount,
        audit: (await q("select * from public.audit_log where user_id = $1", [otherUser])).rowCount,
        breaks: (await q("select * from public.breaks where user_id = $1", [otherUser])).rowCount,
        periods: (await q("select * from public.pay_periods where user_id = $1", [otherUser])).rowCount,
        paychecks: (await q("select * from public.paychecks where user_id = $1", [otherUser])).rowCount,
        invitations: (await q("select * from public.invitations where created_by = $1", [otherUser])).rowCount,
      }));
      expect(r).toEqual({ shift: 0, byUser: 0, settings: 0, profile: 0, rates: 0, audit: 0, breaks: 0, periods: 0, paychecks: 0, invitations: 0 });
    }
  });

  it("users cannot change or delete the other user's settings, periods or paychecks", async () => {
    const upd = await asUser(pool, A.id, (q) => q("update public.pay_settings set hourly_rate = 1 where user_id = $1", [B.id]));
    expect(upd.rowCount).toBe(0);
    const del = await asUser(pool, A.id, (q) => q("delete from public.paychecks where id = $1", [bPaycheck]));
    expect(del.rowCount).toBe(0);
    const updPc = await asUser(pool, A.id, (q) => q("update public.paychecks set actual_net = 1 where id = $1", [bPaycheck]));
    expect(updPc.rowCount).toBe(0);
    const delPp = await asUser(pool, A.id, (q) => q("delete from public.pay_periods where id = $1", [bPeriod]));
    expect(delPp.rowCount).toBe(0);
    const still = await pool.query("select hourly_rate from public.pay_settings where user_id = $1", [B.id]);
    expect(still.rows[0].hourly_rate).toBe("33.2500");
    const pc = await pool.query("select actual_net from public.paychecks where id = $1", [bPaycheck]);
    expect(pc.rows[0].actual_net).toBe("900.00");
  });

  it("users cannot create records owned by the other user", async () => {
    await expectError(
      asUser(pool, A.id, (q) => q("insert into public.pay_periods (user_id, start_date, end_date) values ($1, '2026-10-01', '2026-10-14')", [B.id])),
      /row-level security/,
    );
    // Attaching my paycheck to the other user's pay period fails the composite foreign key / RLS.
    await expectError(
      asUser(pool, A.id, (q) => q("insert into public.paychecks (user_id, pay_period_id) values ($1, $2)", [A.id, bPeriod])),
      /foreign key|row-level security/,
    );
    // Moving my own row to the other user is blocked.
    const aPeriod = (await asUser(pool, A.id, (q) => q("insert into public.pay_periods (user_id, start_date, end_date) values ($1, '2026-11-01', '2026-11-14') returning id", [A.id]))).rows[0].id;
    await expectError(
      asUser(pool, A.id, (q) => q("update public.pay_periods set user_id = $1 where id = $2", [B.id, aPeriod])),
      /row-level security|IMMUTABLE_OWNER/,
    );
  });

  it("shifts, breaks and audit records cannot be written directly through the API", async () => {
    await expectError(asUser(pool, A.id, (q) => q("insert into public.shifts (user_id, started_at, hourly_rate, currency) values ($1, now(), 99, 'USD')", [A.id])), /permission denied/);
    await expectError(asUser(pool, A.id, (q) => q("update public.shifts set hourly_rate = 999 where id = $1", [aShift])), /permission denied/);
    await expectError(asUser(pool, A.id, (q) => q("delete from public.shifts where id = $1", [aShift])), /permission denied/);
    await expectError(asUser(pool, A.id, (q) => q("insert into public.audit_log (user_id, entity, entity_id, action) values ($1, 'shift', $2, 'update')", [A.id, aShift])), /permission denied/);
    await expectError(asUser(pool, A.id, (q) => q("delete from public.audit_log")), /permission denied/);
    await expectError(asUser(pool, A.id, (q) => q("insert into public.breaks (shift_id, user_id, started_at, is_paid) values ($1, $2, now(), false)", [aShift, A.id])), /permission denied/);
    await expectError(asUser(pool, A.id, (q) => q("update public.profiles set is_owner = true")), /permission denied/);
  });

  it("server functions refuse to touch the other user's shifts", async () => {
    const v = (await pool.query("select version from public.shifts where id = $1", [bShift])).rows[0].version;
    await expectError(asUser(pool, A.id, (q) => q("select public.update_shift($1, $2, now() - interval '3 hours', now() - interval '1 hour', 1, 'hacked')", [bShift, v])), /SHIFT_NOT_FOUND/);
    await expectError(asUser(pool, A.id, (q) => q("select public.delete_shift($1, $2)", [bShift, v])), /SHIFT_NOT_FOUND/);
    const still = await pool.query("select hourly_rate, notes from public.shifts where id = $1", [bShift]);
    expect(still.rows[0]).toMatchObject({ hourly_rate: "33.2500", notes: null });
  });

  it("anonymous (logged-out) API requests see nothing and can do nothing", async () => {
    for (const t of ["profiles", "pay_settings", "rate_history", "shifts", "breaks", "pay_periods", "paychecks", "audit_log", "invitations"]) {
      await expectError(asUser(pool, null, (q) => q(`select * from public.${t}`)), /permission denied/);
    }
    for (const fn of ["public.clock_in(gen_random_uuid())", "public.clock_out(gen_random_uuid())", "public.server_now()", "public.recovery_codes_remaining()"]) {
      await expectError(asUser(pool, null, (q) => q(`select ${fn}`)), /permission denied/);
    }
  });

  it("internal tables are unreachable for API users", async () => {
    for (const t of ["app_config", "registration_tickets", "recovery_codes", "recovery_attempts"]) {
      await expectError(asUser(pool, A.id, (q) => q(`select * from wm_private.${t}`)), /permission denied/);
    }
    await expectError(asUser(pool, A.id, (q) => q("select * from wm_meta.applied_migrations")), /permission denied/);
  });

  it("a user holding a stolen request id cannot replay it against another account", async () => {
    const r = rid();
    await asUser(pool, A.id, (q) => q("select public.clock_in($1)", [r]));
    await expectError(asUser(pool, B.id, (q) => q("select public.clock_in($1)", [r])), /REQUEST_ID_CONFLICT/);
    await asUser(pool, A.id, (q) => q("select public.clock_out($1)", [rid()]));
  });
});

describe("account recovery codes", () => {
  it("codes are stored hashed, work once, and are rate limited", async () => {
    const codes = ["AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"];
    await asUser(pool, B.id, (q) => q("select public.replace_recovery_codes($1)", [codes.map(sha)]));
    const left = await asUser(pool, B.id, (q) => q("select public.recovery_codes_remaining() n"));
    expect(left.rows[0].n).toBe(2);
    // A user cannot consume codes; only the server can.
    await expectError(asUser(pool, A.id, (q) => q("select public.wm_consume_recovery_code($1, $2)", [B.email, sha(codes[0])])), /permission denied/);
    const ok = await asService(pool, (q) => q("select public.wm_consume_recovery_code($1, $2) uid", [B.email.toUpperCase(), sha(codes[0])]));
    expect(ok.rows[0].uid).toBe(B.id);
    const again = await asService(pool, (q) => q("select public.wm_consume_recovery_code($1, $2) uid", [B.email, sha(codes[0])]));
    expect(again.rows[0].uid).toBeNull();
    // Another user's valid code does not unlock this account.
    await asUser(pool, A.id, (q) => q("select public.replace_recovery_codes($1)", [[sha("A-ONLY-CODE")]]));
    const cross = await asService(pool, (q) => q("select public.wm_consume_recovery_code($1, $2) uid", [B.email, sha("A-ONLY-CODE")]));
    expect(cross.rows[0].uid).toBeNull();
    for (let i = 0; i < 3; i++) await asService(pool, (q) => q("select public.wm_consume_recovery_code($1, $2)", [B.email, sha("guess" + i)]));
    await expectError(asService(pool, (q) => q("select public.wm_consume_recovery_code($1, $2)", [B.email, sha(codes[1])])), /TOO_MANY_ATTEMPTS/);
  });
});

describe("self-test accounts", () => {
  it("do not consume one of the two real-user slots", async () => {
    const t = await createUser(pool, "selftest");
    const st = await asService(pool, (q) => q("select public.wm_setup_status() s"));
    expect(st.rows[0].s.users).toBe(2);
    await pool.query("delete from auth.users where id = $1", [t.id]);
  });
});
