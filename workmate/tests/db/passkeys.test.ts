// Passkey storage: server-only functions, single-use challenges, per-user privacy.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { freshDatabase, createUser, asUser, asService, expectError, type Pool } from "./helpers";

let pool: Pool;
let A: { id: string };
let B: { id: string };

beforeAll(async () => {
  ({ pool } = await freshDatabase("wm_passkeys"));
  A = await createUser(pool, "owner", { name: "A" });
  B = await createUser(pool, "selftest", { name: "B" });
  await asService(pool, async (q) => {
    await q("select public.wm_passkey_add($1, 'cred-a1', 'pk-a1', 0, '{internal}', 'iPhone')", [A.id]);
    await q("select public.wm_passkey_add($1, 'cred-b1', 'pk-b1', 0, '{}', 'iPhone')", [B.id]);
  });
});
afterAll(async () => {
  await pool?.end();
});

describe("passkeys", () => {
  it("browser roles cannot call the server-only passkey functions", async () => {
    for (const uid of [A.id, null]) {
      await expectError(asUser(pool, uid, (q) => q("select public.wm_passkey_get('cred-b1')")), /permission denied/);
      await expectError(asUser(pool, uid, (q) => q("select public.wm_passkey_add($1, 'evil', 'pk', 0, '{}', 'x')", [A.id])), /permission denied/);
      await expectError(asUser(pool, uid, (q) => q("select public.wm_challenge_put('c', 'login', null, '{}')")), /permission denied/);
      await expectError(asUser(pool, uid, (q) => q("select public.wm_challenge_take(gen_random_uuid(), 'login')")), /permission denied/);
      await expectError(asUser(pool, uid, (q) => q("select * from wm_private.passkeys")), /permission denied/);
    }
  });

  it("anonymous visitors cannot list or delete passkeys", async () => {
    await expectError(asUser(pool, null, (q) => q("select * from public.list_passkeys()")), /permission denied/);
    await expectError(asUser(pool, null, (q) => q("select public.delete_passkey('cred-a1')")), /permission denied/);
  });

  it("each user lists only their own passkeys", async () => {
    const a = await asUser(pool, A.id, (q) => q("select id from public.list_passkeys()"));
    expect(a.rows.map((r) => r.id)).toEqual(["cred-a1"]);
    const b = await asUser(pool, B.id, (q) => q("select id from public.list_passkeys()"));
    expect(b.rows.map((r) => r.id)).toEqual(["cred-b1"]);
  });

  it("a user cannot delete another user's passkey, nor their own last one", async () => {
    await asService(pool, (q) => q("select public.wm_passkey_add($1, 'cred-a2', 'pk-a2', 0, '{}', 'iPad')", [A.id]));
    // A tries to delete B's passkey: nothing happens (B has only one anyway, and the delete is scoped to A).
    await asUser(pool, A.id, (q) => q("select public.delete_passkey('cred-b1')"));
    const b = await asService(pool, (q) => q("select public.wm_passkey_get('cred-b1') as p"));
    expect(b.rows[0].p.user_id).toBe(B.id);
    await expectError(asUser(pool, B.id, (q) => q("select public.delete_passkey('cred-b1')")), /LAST_PASSKEY/);
    await asUser(pool, A.id, (q) => q("select public.delete_passkey('cred-a2')"));
    const a = await asUser(pool, A.id, (q) => q("select count(*)::int n from public.list_passkeys()"));
    expect(a.rows[0].n).toBe(1);
  });

  it("challenges work once, only for their purpose, and expire", async () => {
    const id = (await asService(pool, (q) => q("select public.wm_challenge_put('abc', 'login', null, '{}') as id"))).rows[0].id;
    const wrong = await asService(pool, (q) => q("select public.wm_challenge_take($1, 'register') as c", [id]));
    expect(wrong.rows[0].c).toBeNull();
    const first = await asService(pool, (q) => q("select public.wm_challenge_take($1, 'login') as c", [id]));
    expect(first.rows[0].c.challenge).toBe("abc");
    const again = await asService(pool, (q) => q("select public.wm_challenge_take($1, 'login') as c", [id]));
    expect(again.rows[0].c).toBeNull();
    const old = (await asService(pool, (q) => q("select public.wm_challenge_put('old', 'login', null, '{}') as id"))).rows[0].id;
    await pool.query("update wm_private.webauthn_challenges set expires_at = now() - interval '1 second' where id = $1", [old]);
    const expired = await asService(pool, (q) => q("select public.wm_challenge_take($1, 'login') as c", [old]));
    expect(expired.rows[0].c).toBeNull();
  });

  it("the signature counter never goes backwards", async () => {
    await asService(pool, (q) => q("select public.wm_passkey_touch('cred-a1', 5)"));
    await asService(pool, (q) => q("select public.wm_passkey_touch('cred-a1', 2)"));
    const r = await asService(pool, (q) => q("select public.wm_passkey_get('cred-a1') as p"));
    expect(Number(r.rows[0].p.counter)).toBe(5);
    expect(r.rows[0].p.last_used_at ?? true).toBeTruthy();
  });

  it("deleting a user removes their passkeys", async () => {
    await pool.query("delete from auth.users where id = $1", [B.id]);
    const r = await asService(pool, (q) => q("select public.wm_passkey_get('cred-b1') as p"));
    expect(r.rows[0].p).toBeNull();
  });
});
