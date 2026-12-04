import pg from "pg";
import { readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { migrate } from "../../scripts/migrate.mjs";

export const ADMIN_URL = process.env.TEST_PG_URL ?? "postgres://postgres@localhost:54329/postgres";

export function dbUrl(name: string) {
  const u = new URL(ADMIN_URL);
  u.pathname = "/" + name;
  return u.toString();
}

/** Create a fresh database with the Supabase emulation and all migrations applied. */
export async function freshDatabase(name: string) {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = dbUrl(name);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(readFileSync(path.resolve(import.meta.dirname, "supabase-emulation.sql"), "utf8"));
  await c.end();
  await migrate(url, { log: () => {} });
  const pool = new pg.Pool({ connectionString: url, max: 12 });
  return { url, pool };
}

export type Pool = pg.Pool;

/** Create an auth user through the same closed-registration path the server uses. */
export async function createUser(pool: pg.Pool, kind: "owner" | "invite" | "selftest", opts: { token?: string; name?: string; tz?: string } = {}) {
  const email = `${kind}-${randomUUID().slice(0, 8)}@example.test`;
  await pool.query("select public.wm_prepare_registration($1, $2, $3)", [email, kind, opts.token ?? null]);
  const { rows } = await pool.query(
    "insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id",
    [email, { display_name: opts.name ?? kind, time_zone: opts.tz ?? "America/New_York" }],
  );
  return { id: rows[0].id as string, email };
}

/** Run queries as an authenticated API user (RLS applies), in one transaction. */
export async function asUser<T>(pool: pg.Pool, uid: string | null, fn: (q: (sql: string, params?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${uid ? "authenticated" : "anon"}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(uid ? { sub: uid, role: "authenticated" } : { role: "anon" })]);
    const result = await fn((sql, params) => c.query(sql, params as unknown[]));
    await c.query("commit");
    return result;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Run as the service role (server-side code with the service key). */
export async function asService<T>(pool: pg.Pool, fn: (q: (sql: string, params?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const r = await fn((sql, params) => c.query(sql, params as unknown[]));
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const rid = () => randomUUID();

export async function expectError(p: Promise<unknown>, match: RegExp) {
  try {
    await p;
  } catch (e) {
    const msg = (e as Error).message;
    if (!match.test(msg)) throw new Error(`Expected error matching ${match}, got: ${msg}`);
    return msg;
  }
  throw new Error(`Expected error matching ${match}, but the call succeeded`);
}
