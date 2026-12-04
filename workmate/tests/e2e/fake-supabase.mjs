// Local stand-in for the parts of Supabase's HTTP API that WORKMATE uses
// (Auth: password sign-in, user, admin create/update/delete; Data API:
// table reads/writes with filters and RPC), backed by a real PostgreSQL
// database with the real migrations. Every data request runs as the
// requesting role (anon / authenticated / service_role) with the JWT claims
// set, exactly like PostgREST, so Row Level Security is what decides access.
//
// Test fixture only. Never deployed.
import http from "node:http";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import pg from "pg";

const PORT = Number(process.env.FAKE_SUPABASE_PORT || 54321);
const DB = process.env.FAKE_SUPABASE_DB || "postgres://postgres@localhost:54329/wm_e2e";
const SECRET = "test-jwt-secret-not-for-production";
export const ANON_KEY = sign({ role: "anon", iss: "fake" });
export const SERVICE_KEY = sign({ role: "service_role", iss: "fake" });

const pool = new pg.Pool({ connectionString: DB, max: 10 });
const refresh = new Map();
const otps = new Map();

function b64(o) {
  return Buffer.from(JSON.stringify(o)).toString("base64url");
}
function sign(payload) {
  const h = b64({ alg: "HS256", typ: "JWT" });
  const p = b64(payload);
  return `${h}.${p}.${createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url")}`;
}
function verify(token) {
  const [h, p, s] = (token || "").split(".");
  if (!s || createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return null;
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  if (claims.exp && claims.exp < Date.now() / 1000) return null;
  return claims;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "*", ...headers });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  return raw ? JSON.parse(raw) : {};
}

function claimsOf(req) {
  const auth = req.headers.authorization?.replace(/^Bearer /, "");
  const apikey = req.headers.apikey;
  return verify(auth) || verify(apikey) || null;
}

async function asRole(claims, fn) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const role = claims?.role === "service_role" ? "service_role" : claims?.role === "authenticated" ? "authenticated" : "anon";
    await c.query(`set local role ${role}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims || { role: "anon" })]);
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

function pgError(res, e) {
  const status = e.code === "42501" ? (/permission denied/.test(e.message) ? 401 : 403) : e.code === "PGRST116" ? 406 : 400;
  send(res, status, { code: e.code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
}

// ---------------------------------------------------------------- auth
function userJson(u) {
  return { id: u.id, aud: "authenticated", role: "authenticated", email: u.email, user_metadata: u.raw_user_meta_data || {}, app_metadata: { provider: "email" }, created_at: u.created_at, email_confirmed_at: u.created_at };
}
function session(u) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const rt = randomBytes(16).toString("hex");
  refresh.set(rt, u.id);
  return { access_token: sign({ sub: u.id, role: "authenticated", aud: "authenticated", email: u.email, exp }), token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: rt, user: userJson(u) };
}

async function auth(req, res, path, url) {
  const claims = claimsOf(req);
  if (path === "/auth/v1/token" && req.method === "POST") {
    const body = await readBody(req);
    if (url.searchParams.get("grant_type") === "password") {
      const r = await pool.query("select * from auth.users where lower(email) = lower($1) and encrypted_password = extensions.crypt($2, encrypted_password)", [body.email, body.password]);
      if (!r.rows[0]) return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials", code: "invalid_credentials", msg: "Invalid login credentials" });
      return send(res, 200, session(r.rows[0]));
    }
    if (url.searchParams.get("grant_type") === "refresh_token") {
      const uid = refresh.get(body.refresh_token);
      if (!uid) return send(res, 400, { error: "invalid_grant", msg: "Invalid Refresh Token" });
      refresh.delete(body.refresh_token);
      const r = await pool.query("select * from auth.users where id = $1", [uid]);
      if (!r.rows[0]) return send(res, 400, { error: "invalid_grant" });
      return send(res, 200, session(r.rows[0]));
    }
  }
  if (path === "/auth/v1/user" && req.method === "GET") {
    if (claims?.role !== "authenticated") return send(res, 401, { msg: "invalid JWT" });
    const r = await pool.query("select * from auth.users where id = $1", [claims.sub]);
    return r.rows[0] ? send(res, 200, userJson(r.rows[0])) : send(res, 401, { msg: "User not found" });
  }
  if (path === "/auth/v1/user" && req.method === "PUT") {
    if (claims?.role !== "authenticated") return send(res, 401, { msg: "invalid JWT" });
    const body = await readBody(req);
    if (body.password) await pool.query("update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')) where id = $1", [claims.sub, body.password]);
    const r = await pool.query("select * from auth.users where id = $1", [claims.sub]);
    return send(res, 200, userJson(r.rows[0]));
  }
  if (path === "/auth/v1/logout") return send(res, 204);
  if (path === "/auth/v1/recover") return send(res, 200, {});
  if (path === "/auth/v1/signup" && req.method === "POST") {
    // Public sign-up, as an attacker with the anon key would try it.
    const body = await readBody(req);
    try {
      const r = await pool.query("insert into auth.users (email, encrypted_password) values ($1, extensions.crypt($2, extensions.gen_salt('bf'))) returning *", [body.email, body.password]);
      return send(res, 200, session(r.rows[0]));
    } catch {
      return send(res, 500, { code: 500, msg: "Database error saving new user" });
    }
  }
  if (path === "/auth/v1/admin/generate_link" && req.method === "POST") {
    if (claims?.role !== "service_role") return send(res, 403, { msg: "User not allowed" });
    const body = await readBody(req);
    const r = await pool.query("select * from auth.users where lower(email) = lower($1)", [body.email]);
    if (!r.rows[0]) return send(res, 404, { msg: "User not found" });
    const hashed = randomBytes(20).toString("hex");
    otps.set(hashed, { uid: r.rows[0].id, exp: Date.now() + 60000 });
    return send(res, 200, { ...userJson(r.rows[0]), action_link: "http://fake/verify", email_otp: "000000", hashed_token: hashed, redirect_to: "", verification_type: "magiclink" });
  }
  if (path === "/auth/v1/verify" && req.method === "POST") {
    const body = await readBody(req);
    const o = otps.get(body.token_hash);
    otps.delete(body.token_hash);
    if (!o || o.exp < Date.now()) return send(res, 403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
    const r = await pool.query("select * from auth.users where id = $1", [o.uid]);
    return send(res, 200, session(r.rows[0]));
  }
  if (path.startsWith("/auth/v1/admin/users")) {
    if (claims?.role !== "service_role") return send(res, 403, { msg: "User not allowed" });
    const id = path.split("/")[5];
    if (req.method === "POST") {
      const body = await readBody(req);
      try {
        const r = await pool.query("insert into auth.users (email, encrypted_password, raw_user_meta_data) values (lower($1), extensions.crypt($2, extensions.gen_salt('bf')), $3) returning *", [body.email, body.password, body.user_metadata || {}]);
        return send(res, 200, userJson(r.rows[0]));
      } catch (e) {
        if (e.code === "23505") return send(res, 422, { code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" });
        return send(res, 500, { code: 500, msg: "Database error creating new user" });
      }
    }
    if (req.method === "PUT" && id) {
      const body = await readBody(req);
      if (body.password) await pool.query("update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')) where id = $1", [id, body.password]);
      const r = await pool.query("select * from auth.users where id = $1", [id]);
      return send(res, 200, userJson(r.rows[0]));
    }
    if (req.method === "GET" && id) {
      const r = await pool.query("select * from auth.users where id = $1", [id]);
      return r.rows[0] ? send(res, 200, userJson(r.rows[0])) : send(res, 404, { msg: "User not found" });
    }
    if (req.method === "DELETE" && id) {
      await pool.query("delete from auth.users where id = $1", [id]);
      return send(res, 200, {});
    }
  }
  return send(res, 404, { msg: "not implemented in fake: " + req.method + " " + path });
}

// ---------------------------------------------------------------- data API
const TABLES = new Set(["profiles", "pay_settings", "rate_history", "shifts", "breaks", "pay_periods", "paychecks", "audit_log", "invitations"]);
const IDENT = /^[a-z_][a-z0-9_]*$/;
const EMBED = { breaks: { table: "breaks", fk: "shift_id", order: "started_at" } };

function splitTop(s) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function selectList(sel, alias) {
  if (!sel || sel === "*") return `${alias}.*`;
  return splitTop(sel)
    .map((part) => {
      const m = part.match(/^([a-z_]+)\((.*)\)$/);
      if (m) {
        const rel = EMBED[m[1]];
        if (!rel) throw Object.assign(new Error("unknown embed " + m[1]), { code: "PGRST200" });
        const cols = m[2] === "*" ? null : splitTop(m[2]);
        if (cols) cols.forEach((c) => { if (!IDENT.test(c)) throw new Error("bad column"); });
        const obj = cols ? `json_build_object(${cols.map((c) => `'${c}', e.${c}`).join(", ")})` : "to_json(e)";
        return `coalesce((select json_agg(${obj} order by e.${rel.order}) from public.${rel.table} e where e.${rel.fk} = ${alias}.id), '[]'::json) as ${m[1]}`;
      }
      if (part === "*") return `${alias}.*`;
      if (!IDENT.test(part)) throw new Error("bad column " + part);
      return `${alias}.${part}`;
    })
    .join(", ");
}

function whereClause(url, params) {
  const conds = [];
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    if (!IDENT.test(k)) throw new Error("bad filter");
    const [op, ...rest] = v.split(".");
    const val = rest.join(".");
    const ops = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
    if (ops[op]) {
      params.push(val);
      conds.push(`t.${k} ${ops[op]} $${params.length}`);
    } else if (op === "is") conds.push(`t.${k} is ${val === "null" ? "null" : val === "true" ? "true" : "false"}`);
    else throw new Error("unsupported op " + op);
  }
  return conds.length ? "where " + conds.join(" and ") : "";
}

function orderClause(url) {
  const o = url.searchParams.get("order");
  if (!o) return "";
  return "order by " + o.split(",").map((p) => {
    const [c, dir] = p.split(".");
    if (!IDENT.test(c)) throw new Error("bad order");
    return `t.${c} ${dir === "desc" ? "desc" : "asc"}`;
  }).join(", ");
}

async function rest(req, res, path, url) {
  const claims = claimsOf(req);
  const wantsSingle = (req.headers.accept || "").includes("vnd.pgrst.object");
  const prefer = req.headers.prefer || "";
  try {
    if (path.startsWith("/rest/v1/rpc/")) {
      const fn = path.slice("/rest/v1/rpc/".length);
      if (!IDENT.test(fn)) return send(res, 404, { message: "not found" });
      const body = req.method === "POST" ? await readBody(req) : {};
      const keys = Object.keys(body);
      keys.forEach((k) => { if (!IDENT.test(k)) throw new Error("bad arg"); });
      const params = keys.map((k) => {
        const v = body[k];
        if (Array.isArray(v)) return v.length && v.every((x) => typeof x === "string") ? v : JSON.stringify(v);
        return v !== null && typeof v === "object" ? JSON.stringify(v) : v;
      });
      const call = `public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
      const setof = (await pool.query("select bool_or(proretset) s from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [fn])).rows[0]?.s;
      // Like PostgREST: set-returning functions give a JSON array.
      const sql = setof ? `select coalesce(json_agg(x), '[]'::json) as r from ${call} x` : `select to_json(${call}) as r`;
      const r = await asRole(claims, (c) => c.query(sql, params));
      return send(res, 200, r.rows[0].r);
    }
    const table = path.slice("/rest/v1/".length);
    if (!TABLES.has(table)) return send(res, 404, { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` });
    const params = [];
    const sel = selectList(url.searchParams.get("select") || "*", "t");
    let sql;
    if (req.method === "GET") {
      const limit = url.searchParams.get("limit");
      const offset = url.searchParams.get("offset");
      sql = `select coalesce(json_agg(x), '[]'::json) as rows from (select ${sel} from public.${table} t ${whereClause(url, params)} ${orderClause(url)} ${limit ? `limit ${Number(limit)}` : ""} ${offset ? `offset ${Number(offset)}` : ""}) x`;
    } else {
      const returning = prefer.includes("return=representation");
      if (req.method === "POST") {
        const body = await readBody(req);
        const rows = Array.isArray(body) ? body : [body];
        const cols = Object.keys(rows[0]);
        cols.forEach((c) => { if (!IDENT.test(c)) throw new Error("bad column"); });
        const values = rows.map((r) => "(" + cols.map((c) => { params.push(r[c] !== null && typeof r[c] === "object" ? JSON.stringify(r[c]) : r[c]); return `$${params.length}`; }).join(", ") + ")");
        const conflict = url.searchParams.get("on_conflict");
        const upsert = prefer.includes("resolution=merge-duplicates") && conflict ? ` on conflict (${conflict.split(",").filter((c) => IDENT.test(c)).join(", ")}) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}` : "";
        sql = `with t as (insert into public.${table} (${cols.join(", ")}) values ${values.join(", ")}${upsert} returning *) select coalesce(json_agg(x), '[]'::json) as rows from (select ${sel} from t) x`;
      } else if (req.method === "PATCH") {
        const body = await readBody(req);
        const cols = Object.keys(body);
        cols.forEach((c) => { if (!IDENT.test(c)) throw new Error("bad column"); });
        const sets = cols.map((c) => { params.push(body[c] !== null && typeof body[c] === "object" ? JSON.stringify(body[c]) : body[c]); return `${c} = $${params.length}`; });
        const where = whereClause(url, params);
        sql = `with t as (update public.${table} t set ${sets.join(", ")} ${where} returning t.*) select coalesce(json_agg(x), '[]'::json) as rows from (select ${sel} from t) x`;
      } else if (req.method === "DELETE") {
        const where = whereClause(url, params);
        sql = `with t as (delete from public.${table} t ${where} returning t.*) select coalesce(json_agg(x), '[]'::json) as rows from (select ${sel} from t) x`;
      } else return send(res, 405, {});
      if (!returning && !wantsSingle) {
        await asRole(claims, (c) => c.query(sql, params));
        return send(res, 201);
      }
    }
    const r = await asRole(claims, (c) => c.query(sql, params));
    const rows = r.rows[0].rows;
    if (wantsSingle) {
      if (rows.length !== 1) return send(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: `The result contains ${rows.length} rows` });
      return send(res, 200, rows[0]);
    }
    return send(res, 200, rows, { "Content-Range": `0-${Math.max(0, rows.length - 1)}/*` });
  } catch (e) {
    return pgError(res, e);
  }
}

export function start() {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "OPTIONS") return send(res, 204);
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const path = url.pathname;
      if (path.startsWith("/auth/v1/")) return await auth(req, res, path, url);
      if (path.startsWith("/rest/v1/")) return await rest(req, res, path, url);
      return send(res, 404, { msg: "not found" });
    } catch (e) {
      send(res, 500, { message: e.message });
    }
  });
  return new Promise((resolve) => server.listen(PORT, () => resolve(server)));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  await pool.query("alter table auth.users add column if not exists encrypted_password text");
  await start();
  console.log(JSON.stringify({ port: PORT, anon: ANON_KEY, service: SERVICE_KEY }));
}
void randomUUID;
