#!/usr/bin/env node
// Live privacy & integrity check against the real Supabase project, run on
// every Vercel deploy before the new version can go live. It creates two
// temporary self-test users (they do not use up the two real-user slots),
// exercises the time clock as each, attacks each other's data through the
// public Data API exactly as a malicious phone could, and deletes the test
// users afterwards. Any failure fails the build, so a deployment with broken
// isolation never replaces the running one.
//
// Prints only pass/fail lines — never keys, tokens or record contents.
import { randomUUID, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const results = [];
const check = (name, ok, info = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && info ? ` — ${info}` : ""}`);
};

export async function runSecurityCheck({ url, anonKey, serviceKey, log = console.log }) {
  results.length = 0;
  const base = url.replace(/\/$/, "");
  const H = (key, token) => ({ apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json" });
  const call = async (method, p, { key = anonKey, token, body, headers = {} } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...H(key, token), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { status: r.status, ok: r.ok, json, text };
  };
  const rpc = (fn, args, opts) => call("POST", `/rest/v1/rpc/${fn}`, { ...opts, body: args });
  const rep = { Prefer: "return=representation" };

  const created = [];
  const mkUser = async (label) => {
    const email = `selftest-${label}-${randomUUID().slice(0, 8)}@workmate-selftest.invalid`;
    const password = randomBytes(24).toString("base64url");
    const prep = await rpc("wm_prepare_registration", { p_email: email, p_kind: "selftest", p_token_hash: null }, { key: serviceKey });
    if (!prep.ok) throw new Error(`prepare registration failed (${prep.status}): ${prep.json?.message ?? prep.text}`);
    const u = await call("POST", "/auth/v1/admin/users", { key: serviceKey, body: { email, password, email_confirm: true, user_metadata: { display_name: `Selftest ${label}` } } });
    if (!u.ok) throw new Error(`create test user failed (${u.status}): ${u.json?.msg ?? u.text}`);
    const id = u.json.id ?? u.json.user?.id;
    created.push(id);
    const t = await call("POST", "/auth/v1/token?grant_type=password", { body: { email, password } });
    if (!t.ok) throw new Error(`test sign-in failed (${t.status})`);
    return { id, token: t.json.access_token };
  };

  try {
    // 0. Closed registration: the public sign-up endpoint must refuse.
    const signup = await call("POST", "/auth/v1/signup", { body: { email: `intruder-${randomUUID().slice(0, 8)}@workmate-selftest.invalid`, password: randomBytes(18).toString("base64url") } });
    check("public sign-up is refused", !signup.ok || !signup.json?.user?.id);
    if (signup.ok && signup.json?.user?.id) created.push(signup.json.user.id);
    const prepAnon = await rpc("wm_prepare_registration", { p_email: "x@workmate-selftest.invalid", p_kind: "owner", p_token_hash: null });
    check("anonymous caller cannot authorize sign-ups", !prepAnon.ok);

    const A = await mkUser("a");
    const B = await mkUser("b");
    const as = (u) => ({ token: u.token });

    // 1/2. Each user clocks in and out (server timestamps, rate snapshot).
    for (const u of [A, B]) {
      const rate = u === A ? "19.75" : "31.10";
      const s = await call("PATCH", `/rest/v1/pay_settings?user_id=eq.${u.id}`, { ...as(u), body: { hourly_rate: rate }, headers: rep });
      check(`user ${u === A ? "A" : "B"} can set own hourly rate`, s.ok && s.json?.length === 1);
      const ci = await rpc("clock_in", { p_request_id: randomUUID() }, as(u));
      check(`user ${u === A ? "A" : "B"} can clock in`, ci.ok && ci.json?.user_id === u.id && Number(ci.json?.hourly_rate) === Number(rate), ci.json?.message);
      const co = await rpc("clock_out", { p_request_id: randomUUID() }, as(u));
      check(`user ${u === A ? "A" : "B"} can clock out`, co.ok && co.json?.ended_at && co.json?.paid_seconds >= 1, co.json?.message);
      u.shift = co.json?.id;
    }

    // 3/4. Each sees only their own shifts.
    const aList = await call("GET", "/rest/v1/shifts?select=id,user_id", as(A));
    check("A sees only A's shifts", aList.ok && aList.json.length >= 1 && aList.json.every((r) => r.user_id === A.id));
    const bList = await call("GET", "/rest/v1/shifts?select=id,user_id", as(B));
    check("B sees only B's shifts", bList.ok && bList.json.length >= 1 && bList.json.every((r) => r.user_id === B.id));

    // 5/6. Direct API requests for the other user's records return nothing.
    for (const [me, other, n] of [[A, B, "A→B"], [B, A, "B→A"]]) {
      for (const [t, col, val] of [["shifts", "id", other.shift], ["shifts", "user_id", other.id], ["pay_settings", "user_id", other.id], ["profiles", "id", other.id], ["rate_history", "user_id", other.id], ["audit_log", "user_id", other.id], ["breaks", "user_id", other.id], ["paychecks", "user_id", other.id], ["pay_periods", "user_id", other.id]]) {
        const r = await call("GET", `/rest/v1/${t}?${col}=eq.${val}&select=*`, as(me));
        check(`${n}: cannot read ${t}`, r.ok && Array.isArray(r.json) && r.json.length === 0, `status ${r.status}`);
      }
    }

    // Writes against the other user.
    const upd = await call("PATCH", `/rest/v1/pay_settings?user_id=eq.${B.id}`, { ...as(A), body: { hourly_rate: "1" }, headers: rep });
    check("A cannot change B's hourly rate", !upd.ok || (Array.isArray(upd.json) && upd.json.length === 0));
    const bRate = await call("GET", `/rest/v1/pay_settings?user_id=eq.${B.id}&select=hourly_rate`, { key: serviceKey });
    check("B's hourly rate is unchanged", bRate.ok && Number(bRate.json?.[0]?.hourly_rate) === 31.1);
    const bp = await call("POST", "/rest/v1/pay_periods", { ...as(B), body: { user_id: B.id, start_date: "2020-01-01", end_date: "2020-01-14" }, headers: rep });
    const bpc = await call("POST", "/rest/v1/paychecks", { ...as(B), body: { user_id: B.id, pay_period_id: bp.json?.[0]?.id, status: "received", actual_net: "123.45" }, headers: rep });
    check("B can record own paycheck", bp.ok && bpc.ok);
    const delPc = await call("DELETE", `/rest/v1/paychecks?id=eq.${bpc.json?.[0]?.id}`, { ...as(A), headers: rep });
    check("A cannot delete B's paycheck", !delPc.ok || (Array.isArray(delPc.json) && delPc.json.length === 0));
    const updPc = await call("PATCH", `/rest/v1/paychecks?id=eq.${bpc.json?.[0]?.id}`, { ...as(A), body: { actual_net: "1" }, headers: rep });
    check("A cannot edit B's paycheck", !updPc.ok || (Array.isArray(updPc.json) && updPc.json.length === 0));
    const insForB = await call("POST", "/rest/v1/pay_periods", { ...as(A), body: { user_id: B.id, start_date: "2020-02-01", end_date: "2020-02-14" } });
    check("A cannot create records owned by B", !insForB.ok);
    const vB = await call("GET", `/rest/v1/shifts?id=eq.${B.shift}&select=version`, { key: serviceKey });
    const editB = await rpc("update_shift", { p_shift_id: B.shift, p_expected_version: vB.json?.[0]?.version ?? 1, p_started_at: new Date(Date.now() - 7200e3).toISOString(), p_ended_at: new Date(Date.now() - 3600e3).toISOString(), p_hourly_rate: "999", p_notes: "x" }, as(A));
    check("A cannot edit B's shift via the API", !editB.ok);
    const delB = await rpc("delete_shift", { p_shift_id: B.shift, p_expected_version: vB.json?.[0]?.version ?? 1 }, as(A));
    check("A cannot delete B's shift via the API", !delB.ok);
    const bShiftStill = await call("GET", `/rest/v1/shifts?id=eq.${B.shift}&select=hourly_rate`, { key: serviceKey });
    check("B's shift is untouched", Number(bShiftStill.json?.[0]?.hourly_rate) === 31.1);

    // Financial records can only be written through the audited functions.
    const directIns = await call("POST", "/rest/v1/shifts", { ...as(A), body: { user_id: A.id, started_at: new Date().toISOString(), hourly_rate: "99", currency: "USD" } });
    check("shifts cannot be inserted directly", !directIns.ok);
    const directUpd = await call("PATCH", `/rest/v1/shifts?id=eq.${A.shift}`, { ...as(A), body: { hourly_rate: "99" }, headers: rep });
    check("shifts cannot be edited directly", !directUpd.ok || directUpd.json?.length === 0);
    const auditDel = await call("DELETE", "/rest/v1/audit_log?user_id=eq." + A.id, { ...as(A), headers: rep });
    check("audit log cannot be deleted", !auditDel.ok || auditDel.json?.length === 0);

    // Logged-out access.
    for (const t of ["shifts", "pay_settings", "profiles", "paychecks", "audit_log"]) {
      const r = await call("GET", `/rest/v1/${t}?select=*`);
      check(`anonymous cannot read ${t}`, !r.ok || (Array.isArray(r.json) && r.json.length === 0));
    }
    const anonClock = await rpc("clock_in", { p_request_id: randomUUID() });
    check("anonymous cannot clock in", !anonClock.ok);
    const priv = await call("GET", "/rest/v1/app_config?select=*", as(A));
    check("internal tables are not exposed", !priv.ok);

    // Duplicate / simultaneous punches.
    const burst = await Promise.all(Array.from({ length: 6 }, () => rpc("clock_in", { p_request_id: randomUUID() }, as(A))));
    check("simultaneous clock-ins create exactly one shift", burst.filter((r) => r.ok).length === 1);
    const req = randomUUID();
    const o1 = await rpc("clock_out", { p_request_id: req }, as(A));
    const o2 = await rpc("clock_out", { p_request_id: req }, as(A));
    check("a retried clock-out is idempotent", o1.ok && o2.ok && o1.json?.id === o2.json?.id && o2.json?.replayed === true);
    const o3 = await rpc("clock_out", { p_request_id: randomUUID() }, as(A));
    check("a duplicate clock-out is refused", !o3.ok);
  } catch (e) {
    check("security check ran to completion", false, e.message);
  } finally {
    for (const id of created) {
      const d = await call("DELETE", `/auth/v1/admin/users/${id}`, { key: serviceKey }).catch(() => ({ ok: false }));
      if (!d.ok) log(`WARN  could not delete temporary self-test user`);
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  log(`[security-check] ${results.length - failed}/${results.length} checks passed`);
  return failed === 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !anonKey || !serviceKey) {
    console.log("[security-check] Supabase not connected yet; skipping live security check.");
    process.exit(0);
  }
  if (process.env.WORKMATE_SKIP_SECURITY_CHECK === "1") {
    console.log("[security-check] SKIPPED by WORKMATE_SKIP_SECURITY_CHECK=1");
    process.exit(0);
  }
  runSecurityCheck({ url, anonKey, serviceKey }).then((ok) => process.exit(ok ? 0 : 1));
}
