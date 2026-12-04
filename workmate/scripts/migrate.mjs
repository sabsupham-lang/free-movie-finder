#!/usr/bin/env node
// Applies supabase/migrations/*.sql in order, each exactly once, each in its
// own transaction. Safe to run on every deploy: already-applied files are
// skipped, a changed applied file aborts the deploy, and a lock prevents two
// builds from migrating at the same time.
//
// Connection: DATABASE_URL, or the direct (non-pooled) URL the Supabase
// integration for Vercel provides (POSTGRES_URL_NON_POOLING). If neither is
// set, the script explains and exits successfully so the app can still build
// (it then shows a "setup required" screen).
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, "../supabase/migrations");

export function connectionConfig(url) {
  const u = new URL(url);
  const local = ["localhost", "127.0.0.1"].includes(u.hostname) || u.hostname.startsWith("/") || u.searchParams.get("host")?.startsWith("/");
  // node-postgres treats sslmode in the URL as verify-full; Supabase's pooler and
  // direct hosts use their own CA, so we encrypt but do not pin the chain here.
  u.searchParams.delete("sslmode");
  u.searchParams.delete("supa");
  u.searchParams.delete("pgbouncer");
  return { connectionString: u.toString(), ssl: local ? false : { rejectUnauthorized: false } };
}

export async function migrate(url, { log = console.log } = {}) {
  const client = new pg.Client(connectionConfig(url));
  await client.connect();
  try {
    await client.query("select pg_advisory_lock(7262001)");
    await client.query(`create schema if not exists wm_meta;
      revoke all on schema wm_meta from public;
      create table if not exists wm_meta.applied_migrations (
        name text primary key, sha256 text not null, applied_at timestamptz not null default now())`);
    const { rows } = await client.query("select name, sha256 from wm_meta.applied_migrations");
    const applied = new Map(rows.map((r) => [r.name, r.sha256]));
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    let count = 0;
    for (const file of files) {
      const sql = readFileSync(path.join(dir, file), "utf8");
      const sha = createHash("sha256").update(sql).digest("hex");
      if (applied.has(file)) {
        if (applied.get(file) !== sha) {
          throw new Error(`Migration ${file} was changed after it was applied. Add a new migration instead.`);
        }
        continue;
      }
      log(`[migrate] applying ${file}`);
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into wm_meta.applied_migrations (name, sha256) values ($1, $2)", [file, sha]);
        await client.query("commit");
        count++;
      } catch (e) {
        await client.query("rollback");
        throw new Error(`Migration ${file} failed and was rolled back: ${e.message}`);
      }
    }
    log(`[migrate] done: ${count} applied, ${files.length - count} already up to date`);
    return count;
  } finally {
    await client.query("select pg_advisory_unlock(7262001)").catch(() => {});
    await client.end();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL_NON_POOLING;
  if (!url) {
    console.log("[migrate] No DATABASE_URL / POSTGRES_URL_NON_POOLING set; skipping migrations (Supabase not connected yet).");
    process.exit(0);
  }
  migrate(url).catch((e) => {
    console.error(`[migrate] ERROR: ${e.message}`);
    process.exit(1);
  });
}
