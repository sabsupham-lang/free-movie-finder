# WORKMATE 1.0

Private time clock, earnings and paycheck tracker for exactly two people.
No passwords: each person signs in with Face ID (a passkey saved in iCloud Keychain).
Next.js (App Router) + Supabase (Postgres, Auth, Row Level Security), hosted on Vercel's free plan.

## How it is put together

- `supabase/migrations/` — the whole database: tables, RLS on every private table,
  and the only write paths (clock in/out, breaks, add/edit/delete shift) as
  database functions that use the signed-in user's id. Clients cannot write
  shifts directly.
- `scripts/migrate.mjs` — applies migrations at Vercel build time (`npm run build:vercel`).
- `scripts/prod-security-check.mjs` — after migrating, creates two throwaway users
  on the real database, proves neither can read or change the other's data, then
  deletes them. A failure stops the deploy.
- `src/lib/engine.ts` — earnings engine (decimal money, breaks, overtime, DST-safe days, pay periods).

## Environment variables (Vercel → Project → Settings → Environment Variables)

| Name | Where it comes from |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `POSTGRES_URL_NON_POOLING` | Added automatically when Supabase is connected through Vercel Storage |
| `WORKMATE_SETUP_CODE` | A random code, delivered to the owner as a one-tap link `/setup#<code>`; works once |
| `CRON_SECRET` | A random value; protects the daily keep-alive request |

Nothing secret is stored in this repository.

## Tests

```
npm run test:unit        # earnings engine (28)
npm run test:db          # database security, clock integrity and passkeys on real PostgreSQL (46); needs local Postgres on :54329
node tests/e2e/app.e2e.cjs http://localhost:3210   # two-user iPhone browser test against tests/e2e/fake-supabase.mjs
```

`tests/e2e/fake-supabase.mjs` is a small local stand-in for Supabase's HTTP API,
backed by real PostgreSQL with the real migrations. It is for tests only.
