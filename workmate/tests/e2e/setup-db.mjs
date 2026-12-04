// Creates a fresh local database for end-to-end tests: Supabase emulation + real migrations.
import pg from "pg";
import { readFileSync } from "node:fs";
import { migrate } from "../../scripts/migrate.mjs";

const name = process.argv[2] || "wm_e2e";
const admin = new pg.Client({ connectionString: "postgres://postgres@localhost:54329/postgres" });
await admin.connect();
await admin.query(`drop database if exists ${name} with (force)`);
await admin.query(`create database ${name}`);
await admin.end();
const url = `postgres://postgres@localhost:54329/${name}`;
const c = new pg.Client({ connectionString: url });
await c.connect();
await c.query(readFileSync(new URL("../db/supabase-emulation.sql", import.meta.url), "utf8"));
await c.end();
await migrate(url);
const c2 = new pg.Client({ connectionString: url });
await c2.connect();
await c2.query("alter table auth.users add column if not exists encrypted_password text");
await c2.end();
console.log("ready", url);
