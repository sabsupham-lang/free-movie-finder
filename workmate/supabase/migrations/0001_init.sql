-- WORKMATE 1.0 — initial schema.
--
-- Security model
--   * Every private table has Row Level Security enabled and is keyed to its
--     owner (auth.uid()).
--   * Clients (role "authenticated") may READ their own rows. Writes to the
--     financial record (shifts, breaks, audit log) happen only through
--     SECURITY DEFINER functions below, which check auth.uid(), take the
--     authoritative timestamp from the database clock, and write an audit
--     record. Clients cannot insert/update/delete those tables directly.
--   * Settings, pay periods and paychecks may be written directly, but only
--     rows the caller owns (RLS USING + WITH CHECK).
--   * Internal tables (registration tickets, recovery codes, app config) live
--     in schema wm_private, which is not exposed through the Data API.
--   * Account creation is closed: a BEFORE INSERT trigger on auth.users
--     rejects any sign-up that the server did not pre-authorize (owner setup
--     code or a one-time invitation).

create extension if not exists pgcrypto with schema extensions;
create extension if not exists btree_gist with schema extensions;

create schema if not exists wm_private;
revoke all on schema wm_private from public;

-- ---------------------------------------------------------------------------
-- Internal configuration and onboarding
-- ---------------------------------------------------------------------------

create table wm_private.app_config (
  id boolean primary key default true check (id),
  max_users integer not null default 2 check (max_users between 1 and 10),
  owner_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
insert into wm_private.app_config (id) values (true) on conflict do nothing;

create table wm_private.registration_tickets (
  email text primary key check (email = lower(email)),
  kind text not null check (kind in ('owner', 'invite', 'selftest')),
  invitation_id uuid,
  expires_at timestamptz not null
);

create table wm_private.recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, code_hash)
);

create table wm_private.recovery_attempts (
  id bigint generated always as identity primary key,
  email text not null,
  succeeded boolean not null,
  attempted_at timestamptz not null default now()
);
create index on wm_private.recovery_attempts (email, attempted_at desc);

-- ---------------------------------------------------------------------------
-- Public (RLS-protected) tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  is_owner boolean not null default false,
  is_selftest boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.pay_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  hourly_rate numeric(12, 4) not null default 0 check (hourly_rate >= 0 and hourly_rate <= 100000),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  time_zone text not null default 'America/New_York',
  pay_schedule text not null default 'biweekly'
    check (pay_schedule in ('weekly', 'biweekly', 'semimonthly', 'custom')),
  period_anchor_date date not null default current_date,
  custom_period_days integer not null default 14 check (custom_period_days between 1 and 62),
  pay_date_offset_days integer not null default 5 check (pay_date_offset_days between 0 and 60),
  week_start smallint not null default 1 check (week_start between 1 and 7), -- ISO: 1 = Monday, 7 = Sunday
  tax_estimate_enabled boolean not null default false,
  tax_rate_percent numeric(6, 3) not null default 0 check (tax_rate_percent between 0 and 100),
  fixed_deductions numeric(12, 2) not null default 0 check (fixed_deductions >= 0),
  overtime_enabled boolean not null default false,
  ot_daily_threshold_hours numeric(5, 2) check (ot_daily_threshold_hours is null or (ot_daily_threshold_hours > 0 and ot_daily_threshold_hours <= 24)),
  ot_weekly_threshold_hours numeric(6, 2) check (ot_weekly_threshold_hours is null or (ot_weekly_threshold_hours > 0 and ot_weekly_threshold_hours <= 168)),
  ot_multiplier numeric(4, 2) not null default 1.5 check (ot_multiplier between 1 and 5),
  unpaid_breaks boolean not null default false,
  long_shift_alert_hours numeric(4, 1) not null default 12 check (long_shift_alert_hours between 1 and 48),
  theme text not null default 'dark' check (theme in ('dark', 'light')),
  updated_at timestamptz not null default now()
);

create table public.rate_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  hourly_rate numeric(12, 4) not null,
  currency text not null,
  effective_at timestamptz not null default now()
);
create index rate_history_user_idx on public.rate_history (user_id, effective_at desc);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz,
  hourly_rate numeric(12, 4) not null check (hourly_rate >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  paid_seconds integer check (paid_seconds >= 0),
  break_seconds integer check (break_seconds >= 0),
  gross_earnings numeric(18, 6) check (gross_earnings >= 0),
  notes text check (char_length(notes) <= 1000),
  source text not null default 'clock' check (source in ('clock', 'manual')),
  clock_in_request_id uuid unique,
  clock_out_request_id uuid unique,
  version integer not null default 1,
  is_edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shifts_end_after_start check (ended_at is null or ended_at > started_at),
  constraint shifts_max_length check (ended_at is null or ended_at - started_at <= interval '7 days'),
  constraint shifts_whole_seconds check (
    started_at = date_trunc('second', started_at) and (ended_at is null or ended_at = date_trunc('second', ended_at))
  ),
  constraint shifts_completed_has_totals check (
    (ended_at is null and paid_seconds is null and gross_earnings is null)
    or (ended_at is not null and paid_seconds is not null and gross_earnings is not null and break_seconds is not null)
  ),
  constraint shifts_id_user_unique unique (id, user_id),
  -- No two shifts of the same person may overlap. An active shift extends to infinity.
  constraint shifts_no_overlap exclude using gist (
    user_id with =,
    tstzrange(started_at, coalesce(ended_at, 'infinity'::timestamptz), '[)') with &&
  )
);
-- At most one active (open) shift per person; this is what makes double clock-in impossible.
create unique index shifts_one_active_per_user on public.shifts (user_id) where ended_at is null;
create index shifts_user_started_idx on public.shifts (user_id, started_at desc);

create table public.breaks (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null,
  user_id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  is_paid boolean not null,
  request_id uuid unique,
  end_request_id uuid unique,
  created_at timestamptz not null default now(),
  constraint breaks_shift_fk foreign key (shift_id, user_id) references public.shifts (id, user_id) on delete cascade,
  constraint breaks_end_after_start check (ended_at is null or ended_at > started_at),
  constraint breaks_whole_seconds check (
    started_at = date_trunc('second', started_at) and (ended_at is null or ended_at = date_trunc('second', ended_at))
  ),
  constraint breaks_no_overlap exclude using gist (
    shift_id with =,
    tstzrange(started_at, coalesce(ended_at, 'infinity'::timestamptz), '[)') with &&
  )
);
create unique index breaks_one_open_per_shift on public.breaks (shift_id) where ended_at is null;
create index breaks_user_idx on public.breaks (user_id, started_at);

create table public.pay_periods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  start_date date not null,
  end_date date not null,
  pay_date date,
  created_at timestamptz not null default now(),
  constraint pay_periods_dates check (end_date >= start_date and end_date - start_date <= 62),
  constraint pay_periods_unique unique (user_id, start_date, end_date),
  constraint pay_periods_id_user_unique unique (id, user_id)
);

create table public.paychecks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  pay_period_id uuid not null,
  status text not null default 'expected' check (status in ('expected', 'received')),
  actual_gross numeric(12, 2) check (actual_gross >= 0),
  actual_net numeric(12, 2) check (actual_net >= 0),
  received_on date,
  estimated_gross_snapshot numeric(12, 2),
  estimated_net_snapshot numeric(12, 2),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paychecks_period_fk foreign key (pay_period_id, user_id) references public.pay_periods (id, user_id) on delete cascade,
  constraint paychecks_one_per_period unique (user_id, pay_period_id),
  constraint paychecks_received_has_amount check (status <> 'received' or actual_net is not null)
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entity text not null check (entity in ('shift', 'break')),
  entity_id uuid not null,
  action text not null check (action in ('clock_in', 'clock_out', 'break_start', 'break_end', 'create', 'update', 'delete')),
  old_values jsonb,
  new_values jsonb,
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);
create index audit_log_user_idx on public.audit_log (user_id, created_at desc);
create index audit_log_entity_idx on public.audit_log (entity_id);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Privileges: start from nothing, grant the minimum.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all tables in schema wm_private from anon, authenticated;

grant select, update (display_name, updated_at) on public.profiles to authenticated;
grant select, update on public.pay_settings to authenticated;
grant select on public.rate_history to authenticated;
grant select on public.shifts to authenticated;
grant select on public.breaks to authenticated;
grant select, insert, update, delete on public.pay_periods to authenticated;
grant select, insert, update, delete on public.paychecks to authenticated;
grant select on public.audit_log to authenticated;
grant select on public.invitations to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security — every public table, every command.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.pay_settings enable row level security;
alter table public.rate_history enable row level security;
alter table public.shifts enable row level security;
alter table public.breaks enable row level security;
alter table public.pay_periods enable row level security;
alter table public.paychecks enable row level security;
alter table public.audit_log enable row level security;
alter table public.invitations enable row level security;
alter table wm_private.app_config enable row level security;
alter table wm_private.registration_tickets enable row level security;
alter table wm_private.recovery_codes enable row level security;
alter table wm_private.recovery_attempts enable row level security;

-- profiles
create policy profiles_select_own on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy profiles_insert_none on public.profiles for insert to authenticated with check (false);
create policy profiles_delete_none on public.profiles for delete to authenticated using (false);

-- pay_settings
create policy pay_settings_select_own on public.pay_settings for select to authenticated using (user_id = (select auth.uid()));
create policy pay_settings_update_own on public.pay_settings for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy pay_settings_insert_none on public.pay_settings for insert to authenticated with check (false);
create policy pay_settings_delete_none on public.pay_settings for delete to authenticated using (false);

-- rate_history (written by trigger only)
create policy rate_history_select_own on public.rate_history for select to authenticated using (user_id = (select auth.uid()));
create policy rate_history_insert_none on public.rate_history for insert to authenticated with check (false);
create policy rate_history_update_none on public.rate_history for update to authenticated using (false);
create policy rate_history_delete_none on public.rate_history for delete to authenticated using (false);

-- shifts (written through functions only)
create policy shifts_select_own on public.shifts for select to authenticated using (user_id = (select auth.uid()));
create policy shifts_insert_none on public.shifts for insert to authenticated with check (false);
create policy shifts_update_none on public.shifts for update to authenticated using (false);
create policy shifts_delete_none on public.shifts for delete to authenticated using (false);

-- breaks (written through functions only)
create policy breaks_select_own on public.breaks for select to authenticated using (user_id = (select auth.uid()));
create policy breaks_insert_none on public.breaks for insert to authenticated with check (false);
create policy breaks_update_none on public.breaks for update to authenticated using (false);
create policy breaks_delete_none on public.breaks for delete to authenticated using (false);

-- pay_periods
create policy pay_periods_select_own on public.pay_periods for select to authenticated using (user_id = (select auth.uid()));
create policy pay_periods_insert_own on public.pay_periods for insert to authenticated with check (user_id = (select auth.uid()));
create policy pay_periods_update_own on public.pay_periods for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy pay_periods_delete_own on public.pay_periods for delete to authenticated using (user_id = (select auth.uid()));

-- paychecks
create policy paychecks_select_own on public.paychecks for select to authenticated using (user_id = (select auth.uid()));
create policy paychecks_insert_own on public.paychecks for insert to authenticated with check (user_id = (select auth.uid()));
create policy paychecks_update_own on public.paychecks for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy paychecks_delete_own on public.paychecks for delete to authenticated using (user_id = (select auth.uid()));

-- audit_log (append-only, written through functions only)
create policy audit_select_own on public.audit_log for select to authenticated using (user_id = (select auth.uid()));
create policy audit_insert_none on public.audit_log for insert to authenticated with check (false);
create policy audit_update_none on public.audit_log for update to authenticated using (false);
create policy audit_delete_none on public.audit_log for delete to authenticated using (false);

-- invitations (created through a function; only the creator can see them)
create policy invitations_select_own on public.invitations for select to authenticated using (created_by = (select auth.uid()));
create policy invitations_insert_none on public.invitations for insert to authenticated with check (false);
create policy invitations_update_none on public.invitations for update to authenticated using (false);
create policy invitations_delete_none on public.invitations for delete to authenticated using (false);

-- ---------------------------------------------------------------------------
-- Helpers and triggers
-- ---------------------------------------------------------------------------

create or replace function wm_private.require_uid() returns uuid
language plpgsql stable set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '28000';
  end if;
  return uid;
end $$;

create or replace function wm_private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles for each row execute function wm_private.touch_updated_at();
create trigger pay_settings_touch before update on public.pay_settings for each row execute function wm_private.touch_updated_at();
create trigger paychecks_touch before update on public.paychecks for each row execute function wm_private.touch_updated_at();

-- Settings validation (time zone must be a real IANA zone) and rate history.
create or replace function wm_private.pay_settings_validate() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.time_zone) then
    raise exception 'INVALID_TIME_ZONE: %', new.time_zone using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and new.user_id <> old.user_id then
    raise exception 'IMMUTABLE_OWNER' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger pay_settings_validate before insert or update on public.pay_settings
  for each row execute function wm_private.pay_settings_validate();

create or replace function wm_private.pay_settings_rate_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.hourly_rate is distinct from old.hourly_rate or new.currency is distinct from old.currency then
    insert into public.rate_history (user_id, hourly_rate, currency) values (new.user_id, new.hourly_rate, new.currency);
  end if;
  return new;
end $$;
create trigger pay_settings_rate_history after insert or update on public.pay_settings
  for each row execute function wm_private.pay_settings_rate_history();

-- Prevent moving pay periods / paychecks between owners.
create or replace function wm_private.immutable_user_id() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.user_id <> old.user_id then
    raise exception 'IMMUTABLE_OWNER' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger pay_periods_immutable_owner before update on public.pay_periods for each row execute function wm_private.immutable_user_id();
create trigger paychecks_immutable_owner before update on public.paychecks for each row execute function wm_private.immutable_user_id();

-- ---------------------------------------------------------------------------
-- Closed registration: only pre-authorized sign-ups may create auth users.
-- ---------------------------------------------------------------------------

create or replace function wm_private.before_auth_user_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t wm_private.registration_tickets;
begin
  select * into t from wm_private.registration_tickets
   where email = lower(new.email) and expires_at > now();
  if not found then
    raise exception 'REGISTRATION_CLOSED' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function wm_private.after_auth_user_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t wm_private.registration_tickets;
  cfg wm_private.app_config;
  real_users integer;
  n integer;
  name text;
begin
  -- Serialize all registrations.
  select * into cfg from wm_private.app_config where id for update;

  delete from wm_private.registration_tickets
   where email = lower(new.email) and expires_at > now()
  returning * into t;
  if not found then
    raise exception 'REGISTRATION_CLOSED' using errcode = '42501';
  end if;

  if t.kind <> 'selftest' then
    select count(*) into real_users from public.profiles where not is_selftest;
    if real_users >= cfg.max_users then
      raise exception 'USER_LIMIT_REACHED' using errcode = '42501';
    end if;
  end if;

  if t.kind = 'owner' then
    if cfg.owner_id is not null then
      raise exception 'OWNER_ALREADY_EXISTS' using errcode = '42501';
    end if;
    update wm_private.app_config set owner_id = new.id where id;
  elsif t.kind = 'invite' then
    update public.invitations
       set used_at = now(), used_by = new.id
     where id = t.invitation_id and used_at is null and revoked_at is null and expires_at > now();
    get diagnostics n = row_count;
    if n <> 1 then
      raise exception 'INVITATION_INVALID' using errcode = '42501';
    end if;
  end if;

  name := coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1));
  insert into public.profiles (id, display_name, is_owner, is_selftest)
  values (new.id, left(name, 60), t.kind = 'owner', t.kind = 'selftest');
  insert into public.pay_settings (user_id, time_zone)
  values (
    new.id,
    coalesce(
      (select z.name from pg_catalog.pg_timezone_names z where z.name = new.raw_user_meta_data ->> 'time_zone'),
      'America/New_York'
    )
  );
  return new;
end $$;

drop trigger if exists workmate_before_auth_user_insert on auth.users;
create trigger workmate_before_auth_user_insert before insert on auth.users
  for each row execute function wm_private.before_auth_user_insert();
drop trigger if exists workmate_after_auth_user_insert on auth.users;
create trigger workmate_after_auth_user_insert after insert on auth.users
  for each row execute function wm_private.after_auth_user_insert();

-- Server-only (service_role): authorize one upcoming sign-up.
create or replace function public.wm_prepare_registration(p_email text, p_kind text, p_token_hash text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cfg wm_private.app_config;
  inv public.invitations;
  real_users integer;
  em text := lower(trim(p_email));
begin
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  select * into cfg from wm_private.app_config where id;
  select count(*) into real_users from public.profiles where not is_selftest;

  if p_kind = 'owner' then
    if cfg.owner_id is not null then
      raise exception 'OWNER_ALREADY_EXISTS' using errcode = '42501';
    end if;
  elsif p_kind = 'invite' then
    select * into inv from public.invitations
     where token_hash = p_token_hash and used_at is null and revoked_at is null and expires_at > now();
    if not found then
      raise exception 'INVITATION_INVALID' using errcode = '42501';
    end if;
  elsif p_kind <> 'selftest' then
    raise exception 'INVALID_KIND' using errcode = '22023';
  end if;

  if p_kind <> 'selftest' and real_users >= cfg.max_users then
    raise exception 'USER_LIMIT_REACHED' using errcode = '42501';
  end if;

  insert into wm_private.registration_tickets (email, kind, invitation_id, expires_at)
  values (em, p_kind, inv.id, now() + interval '2 minutes')
  on conflict (email) do update set kind = excluded.kind, invitation_id = excluded.invitation_id, expires_at = excluded.expires_at;
  return jsonb_build_object('ok', true);
end $$;

-- Server-only: is the owner account still to be created?
create or replace function public.wm_setup_status() returns jsonb
language sql security definer stable set search_path = '' as $$
  select jsonb_build_object(
    'owner_exists', (select owner_id is not null from wm_private.app_config where id),
    'users', (select count(*) from public.profiles where not is_selftest),
    'max_users', (select max_users from wm_private.app_config where id)
  );
$$;

-- Authenticated (owner only): register a one-time invitation. The plaintext
-- token never reaches the database; only its SHA-256 hash.
create or replace function public.create_invitation(p_token_hash text, p_valid_hours integer default 72)
returns public.invitations
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  cfg wm_private.app_config;
  real_users integer;
  pending integer;
  inv public.invitations;
begin
  select * into cfg from wm_private.app_config where id;
  if cfg.owner_id is distinct from uid then
    raise exception 'ONLY_OWNER_CAN_INVITE' using errcode = '42501';
  end if;
  if p_valid_hours not between 1 and 168 then
    raise exception 'INVALID_EXPIRY' using errcode = '22023';
  end if;
  select count(*) into real_users from public.profiles where not is_selftest;
  if real_users >= cfg.max_users then
    raise exception 'USER_LIMIT_REACHED' using errcode = '42501';
  end if;
  -- Only one live invitation at a time: revoke older unused ones.
  update public.invitations set revoked_at = now()
   where created_by = uid and used_at is null and revoked_at is null;
  insert into public.invitations (created_by, token_hash, expires_at)
  values (uid, p_token_hash, now() + make_interval(hours => p_valid_hours))
  returning * into inv;
  return inv;
end $$;

create or replace function public.revoke_invitation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := wm_private.require_uid();
begin
  update public.invitations set revoked_at = now()
   where id = p_id and created_by = uid and used_at is null and revoked_at is null;
end $$;

-- Is a given invitation token usable? (Server-only; used to render the join page.)
create or replace function public.wm_check_invitation(p_token_hash text) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1 from public.invitations
     where token_hash = p_token_hash and used_at is null and revoked_at is null and expires_at > now()
  ) and (select count(*) from public.profiles where not is_selftest) < (select max_users from wm_private.app_config where id);
$$;

-- ---------------------------------------------------------------------------
-- Account recovery codes (shown once; only SHA-256 hashes stored).
-- ---------------------------------------------------------------------------

-- Authenticated: replace my recovery codes.
create or replace function public.replace_recovery_codes(p_hashes text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare uid uuid := wm_private.require_uid();
begin
  if array_length(p_hashes, 1) is null or array_length(p_hashes, 1) > 20 then
    raise exception 'INVALID_CODES' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_hashes) h where h !~ '^[0-9a-f]{64}$') then
    raise exception 'INVALID_CODES' using errcode = '22023';
  end if;
  delete from wm_private.recovery_codes where user_id = uid;
  insert into wm_private.recovery_codes (user_id, code_hash) select uid, h from unnest(p_hashes) h;
  return array_length(p_hashes, 1);
end $$;

-- Authenticated: how many unused codes do I have?
create or replace function public.recovery_codes_remaining() returns integer
language sql security definer stable set search_path = '' as $$
  select count(*)::integer from wm_private.recovery_codes where user_id = auth.uid() and used_at is null;
$$;

-- Server-only: set recovery codes for a freshly created user.
create or replace function public.wm_set_recovery_codes(p_user_id uuid, p_hashes text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from wm_private.recovery_codes where user_id = p_user_id;
  insert into wm_private.recovery_codes (user_id, code_hash) select p_user_id, h from unnest(p_hashes) h;
end $$;

-- Server-only: consume a recovery code. Rate-limited per email.
create or replace function public.wm_consume_recovery_code(p_email text, p_code_hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  em text := lower(trim(p_email));
  failures integer;
  uid uuid;
  code_id uuid;
begin
  select count(*) into failures from wm_private.recovery_attempts
   where email = em and not succeeded and attempted_at > now() - interval '1 hour';
  if failures >= 5 then
    raise exception 'TOO_MANY_ATTEMPTS' using errcode = '42501';
  end if;

  select u.id into uid from auth.users u where lower(u.email) = em;
  if uid is not null then
    update wm_private.recovery_codes set used_at = now()
     where id = (select id from wm_private.recovery_codes
                  where user_id = uid and code_hash = p_code_hash and used_at is null
                  limit 1 for update)
    returning id into code_id;
  end if;

  insert into wm_private.recovery_attempts (email, succeeded) values (em, code_id is not null);
  if code_id is null then
    return null;
  end if;
  return uid;
end $$;

-- ---------------------------------------------------------------------------
-- Time clock — the only way shifts and breaks are written.
-- All timestamps come from the database clock, truncated to whole seconds.
-- ---------------------------------------------------------------------------

create or replace function wm_private.shift_json(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(s) || jsonb_build_object(
    'breaks', coalesce((select jsonb_agg(to_jsonb(b) order by b.started_at) from public.breaks b where b.shift_id = s.id), '[]'::jsonb)
  )
  from public.shifts s where s.id = p_id;
$$;

create or replace function wm_private.audit(p_user uuid, p_entity text, p_id uuid, p_action text, p_old jsonb, p_new jsonb, p_reason text)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (user_id, entity, entity_id, action, old_values, new_values, reason)
  values (p_user, p_entity, p_id, p_action, p_old, p_new, left(p_reason, 500));
$$;

-- Recalculate a completed shift's totals from its timestamps and breaks.
create or replace function wm_private.recompute_shift(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts;
  unpaid integer;
  total integer;
begin
  select * into s from public.shifts where id = p_id;
  if s.ended_at is null then
    return;
  end if;
  select coalesce(sum(extract(epoch from (least(coalesce(b.ended_at, s.ended_at), s.ended_at) - greatest(b.started_at, s.started_at))))::integer, 0)
    into unpaid
    from public.breaks b
   where b.shift_id = p_id and not b.is_paid
     and b.started_at < s.ended_at and coalesce(b.ended_at, s.ended_at) > s.started_at;
  total := extract(epoch from (s.ended_at - s.started_at))::integer;
  update public.shifts
     set break_seconds = unpaid,
         paid_seconds = greatest(total - unpaid, 0),
         gross_earnings = round(greatest(total - unpaid, 0)::numeric * s.hourly_rate / 3600, 6),
         updated_at = now()
   where id = p_id;
end $$;

create or replace function wm_private.raise_overlap(p_uid uuid, p_start timestamptz, p_end timestamptz, p_ignore uuid)
returns void language plpgsql stable set search_path = '' as $$
declare c record;
begin
  select id, started_at, ended_at into c from public.shifts
   where user_id = p_uid and (p_ignore is null or id <> p_ignore)
     and tstzrange(started_at, coalesce(ended_at, 'infinity'::timestamptz), '[)')
         && tstzrange(p_start, coalesce(p_end, 'infinity'::timestamptz), '[)')
   order by started_at limit 1;
  if found then
    raise exception 'OVERLAPPING_SHIFT' using errcode = '23P01',
      detail = jsonb_build_object('conflict_id', c.id, 'started_at', c.started_at, 'ended_at', c.ended_at)::text;
  end if;
end $$;

create or replace function public.clock_in(p_request_id uuid, p_notes text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  st public.pay_settings;
  existing public.shifts;
  new_id uuid;
  ts timestamptz := date_trunc('second', now());
begin
  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED' using errcode = '22023';
  end if;
  -- Serialize this user's clock operations (also makes retries safe).
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  -- Idempotency: a retried request returns the shift it already created.
  select * into existing from public.shifts where clock_in_request_id = p_request_id;
  if found then
    if existing.user_id <> uid then
      raise exception 'REQUEST_ID_CONFLICT' using errcode = '42501';
    end if;
    return wm_private.shift_json(existing.id) || jsonb_build_object('replayed', true);
  end if;

  if exists (select 1 from public.shifts where user_id = uid and ended_at is null) then
    raise exception 'ALREADY_CLOCKED_IN' using errcode = 'P0001';
  end if;
  -- Clocking back in within the same second as a clock-out starts right after it.
  select greatest(ts, coalesce(max(ended_at), ts)) into ts
    from public.shifts where user_id = uid and ended_at > ts - interval '1 minute';
  perform wm_private.raise_overlap(uid, ts, null, null);

  select * into st from public.pay_settings where user_id = uid;
  insert into public.shifts (user_id, started_at, hourly_rate, currency, notes, source, clock_in_request_id)
  values (uid, ts, coalesce(st.hourly_rate, 0), coalesce(st.currency, 'USD'), nullif(trim(p_notes), ''), 'clock', p_request_id)
  returning id into new_id;

  perform wm_private.audit(uid, 'shift', new_id, 'clock_in', null, wm_private.shift_json(new_id), null);
  return wm_private.shift_json(new_id);
end $$;

create or replace function public.clock_out(p_request_id uuid, p_shift_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  existing public.shifts;
  s public.shifts;
  ts timestamptz := date_trunc('second', now());
begin
  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  select * into existing from public.shifts where clock_out_request_id = p_request_id;
  if found then
    if existing.user_id <> uid then
      raise exception 'REQUEST_ID_CONFLICT' using errcode = '42501';
    end if;
    return wm_private.shift_json(existing.id) || jsonb_build_object('replayed', true);
  end if;

  select * into s from public.shifts
   where user_id = uid and ended_at is null and (p_shift_id is null or id = p_shift_id)
   for update;
  if not found then
    raise exception 'NOT_CLOCKED_IN' using errcode = 'P0001';
  end if;
  if ts <= s.started_at then
    ts := s.started_at + interval '1 second';
  end if;
  -- An open break that began this very second still needs one second of length.
  select greatest(ts, coalesce(max(started_at) + interval '1 second', ts)) into ts
    from public.breaks where shift_id = s.id and ended_at is null;

  -- Close any open break at the same instant.
  update public.breaks set ended_at = ts
   where shift_id = s.id and ended_at is null;

  update public.shifts
     set ended_at = ts, clock_out_request_id = p_request_id, updated_at = now(),
         paid_seconds = 0, break_seconds = 0, gross_earnings = 0 -- recomputed just below
   where id = s.id;
  perform wm_private.recompute_shift(s.id);
  perform wm_private.audit(uid, 'shift', s.id, 'clock_out', to_jsonb(s), wm_private.shift_json(s.id), null);
  return wm_private.shift_json(s.id);
end $$;

create or replace function public.start_break(p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  s public.shifts;
  st public.pay_settings;
  b public.breaks;
  ts timestamptz := date_trunc('second', now());
begin
  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  select * into b from public.breaks where request_id = p_request_id;
  if found then
    if b.user_id <> uid then
      raise exception 'REQUEST_ID_CONFLICT' using errcode = '42501';
    end if;
    return wm_private.shift_json(b.shift_id) || jsonb_build_object('replayed', true);
  end if;
  select * into s from public.shifts where user_id = uid and ended_at is null for update;
  if not found then
    raise exception 'NOT_CLOCKED_IN' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.breaks where shift_id = s.id and ended_at is null) then
    raise exception 'ALREADY_ON_BREAK' using errcode = 'P0001';
  end if;
  if ts < s.started_at then
    ts := s.started_at;
  end if;
  -- A new break cannot start inside (or at the end second of) a previous one.
  select greatest(ts, coalesce(max(ended_at), ts)) into ts from public.breaks where shift_id = s.id;
  select * into st from public.pay_settings where user_id = uid;
  insert into public.breaks (shift_id, user_id, started_at, is_paid, request_id)
  values (s.id, uid, ts, not coalesce(st.unpaid_breaks, false), p_request_id)
  returning * into b;
  perform wm_private.audit(uid, 'break', b.id, 'break_start', null, to_jsonb(b), null);
  return wm_private.shift_json(s.id);
end $$;

create or replace function public.end_break(p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  b public.breaks;
  nb public.breaks;
  ts timestamptz := date_trunc('second', now());
begin
  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  select * into b from public.breaks where end_request_id = p_request_id;
  if found then
    if b.user_id <> uid then
      raise exception 'REQUEST_ID_CONFLICT' using errcode = '42501';
    end if;
    return wm_private.shift_json(b.shift_id) || jsonb_build_object('replayed', true);
  end if;
  select b2.* into b from public.breaks b2
    join public.shifts s on s.id = b2.shift_id
   where b2.user_id = uid and b2.ended_at is null and s.ended_at is null
   for update of b2;
  if not found then
    raise exception 'NOT_ON_BREAK' using errcode = 'P0001';
  end if;
  update public.breaks set ended_at = greatest(ts, b.started_at + interval '1 second'), end_request_id = p_request_id
   where id = b.id returning * into nb;
  perform wm_private.audit(uid, 'break', b.id, 'break_end', to_jsonb(b), to_jsonb(nb), null);
  return wm_private.shift_json(b.shift_id);
end $$;

-- Validate and insert a JSON array of breaks [{started_at, ended_at, is_paid}] for a shift.
create or replace function wm_private.insert_breaks(p_uid uuid, p_shift public.shifts, p_breaks jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  bs timestamptz;
  be timestamptz;
begin
  if p_breaks is null or jsonb_typeof(p_breaks) <> 'array' then
    return;
  end if;
  if jsonb_array_length(p_breaks) > 20 then
    raise exception 'TOO_MANY_BREAKS' using errcode = '22023';
  end if;
  for item in select * from jsonb_array_elements(p_breaks) loop
    bs := date_trunc('second', (item ->> 'started_at')::timestamptz);
    be := date_trunc('second', (item ->> 'ended_at')::timestamptz);
    if bs is null or be is null or be <= bs then
      raise exception 'INVALID_BREAK' using errcode = '22023';
    end if;
    if bs < p_shift.started_at or (p_shift.ended_at is not null and be > p_shift.ended_at) then
      raise exception 'BREAK_OUTSIDE_SHIFT' using errcode = '22023';
    end if;
    insert into public.breaks (shift_id, user_id, started_at, ended_at, is_paid)
    values (p_shift.id, p_uid, bs, be, coalesce((item ->> 'is_paid')::boolean, false));
  end loop;
exception
  when exclusion_violation then
    raise exception 'OVERLAPPING_BREAKS' using errcode = '23P01';
end $$;

-- Add a missing shift by hand.
create or replace function public.create_manual_shift(
  p_request_id uuid,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_hourly_rate numeric default null,
  p_notes text default null,
  p_breaks jsonb default '[]'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  st public.pay_settings;
  existing public.shifts;
  s public.shifts;
  ts_start timestamptz := date_trunc('second', p_started_at);
  ts_end timestamptz := date_trunc('second', p_ended_at);
begin
  if p_request_id is null then
    raise exception 'REQUEST_ID_REQUIRED' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  select * into existing from public.shifts where clock_in_request_id = p_request_id;
  if found then
    if existing.user_id <> uid then
      raise exception 'REQUEST_ID_CONFLICT' using errcode = '42501';
    end if;
    return wm_private.shift_json(existing.id) || jsonb_build_object('replayed', true);
  end if;
  if ts_start is null or ts_end is null or ts_end <= ts_start then
    raise exception 'INVALID_TIMES' using errcode = '22023';
  end if;
  if ts_end > now() + interval '5 minutes' then
    raise exception 'FUTURE_SHIFT' using errcode = '22023';
  end if;
  if p_hourly_rate is not null and (p_hourly_rate < 0 or p_hourly_rate > 100000) then
    raise exception 'INVALID_RATE' using errcode = '22023';
  end if;
  perform wm_private.raise_overlap(uid, ts_start, ts_end, null);
  select * into st from public.pay_settings where user_id = uid;

  insert into public.shifts (user_id, started_at, ended_at, hourly_rate, currency, notes, source, clock_in_request_id,
                             paid_seconds, break_seconds, gross_earnings, is_edited)
  values (uid, ts_start, ts_end, coalesce(p_hourly_rate, st.hourly_rate, 0), coalesce(st.currency, 'USD'),
          nullif(trim(p_notes), ''), 'manual', p_request_id, 0, 0, 0, false)
  returning * into s;
  perform wm_private.insert_breaks(uid, s, p_breaks);
  perform wm_private.recompute_shift(s.id);
  perform wm_private.audit(uid, 'shift', s.id, 'create', null, wm_private.shift_json(s.id), 'manual entry');
  return wm_private.shift_json(s.id);
end $$;

-- Edit a shift. Requires the version the user was looking at, so a stale
-- screen can never silently overwrite a newer record.
create or replace function public.update_shift(
  p_shift_id uuid,
  p_expected_version integer,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_hourly_rate numeric,
  p_notes text,
  p_breaks jsonb default null,
  p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  s public.shifts;
  old jsonb;
  ts_start timestamptz := date_trunc('second', p_started_at);
  ts_end timestamptz := date_trunc('second', p_ended_at);
begin
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  select * into s from public.shifts where id = p_shift_id and user_id = uid for update;
  if not found then
    raise exception 'SHIFT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if s.version <> p_expected_version then
    raise exception 'STALE_VERSION' using errcode = '40001';
  end if;
  if ts_start is null then
    raise exception 'INVALID_TIMES' using errcode = '22023';
  end if;
  if s.ended_at is null and ts_end is not null then
    raise exception 'USE_CLOCK_OUT' using errcode = '22023';
  end if;
  if s.ended_at is not null and (ts_end is null or ts_end <= ts_start) then
    raise exception 'INVALID_TIMES' using errcode = '22023';
  end if;
  if ts_start > now() or (ts_end is not null and ts_end > now() + interval '5 minutes') then
    raise exception 'FUTURE_SHIFT' using errcode = '22023';
  end if;
  if p_hourly_rate is null or p_hourly_rate < 0 or p_hourly_rate > 100000 then
    raise exception 'INVALID_RATE' using errcode = '22023';
  end if;
  perform wm_private.raise_overlap(uid, ts_start, ts_end, s.id);

  old := wm_private.shift_json(s.id);
  if p_breaks is not null then
    delete from public.breaks where shift_id = s.id;
  end if;
  update public.shifts
     set started_at = ts_start,
         ended_at = ts_end,
         hourly_rate = p_hourly_rate,
         notes = nullif(trim(p_notes), ''),
         version = version + 1,
         is_edited = true,
         updated_at = now()
   where id = s.id
  returning * into s;
  if p_breaks is not null then
    perform wm_private.insert_breaks(uid, s, p_breaks);
  elsif exists (select 1 from public.breaks b where b.shift_id = s.id
                 and (b.started_at < s.started_at or (s.ended_at is not null and coalesce(b.ended_at, s.ended_at) > s.ended_at))) then
    raise exception 'BREAK_OUTSIDE_SHIFT' using errcode = '22023';
  end if;
  perform wm_private.recompute_shift(s.id);
  perform wm_private.audit(uid, 'shift', s.id, 'update', old, wm_private.shift_json(s.id), p_reason);
  return wm_private.shift_json(s.id);
end $$;

create or replace function public.delete_shift(p_shift_id uuid, p_expected_version integer, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := wm_private.require_uid();
  s public.shifts;
  old jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('workmate-clock:' || uid::text));
  select * into s from public.shifts where id = p_shift_id and user_id = uid for update;
  if not found then
    raise exception 'SHIFT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if s.version <> p_expected_version then
    raise exception 'STALE_VERSION' using errcode = '40001';
  end if;
  old := wm_private.shift_json(s.id);
  delete from public.shifts where id = s.id;
  perform wm_private.audit(uid, 'shift', s.id, 'delete', old, null, p_reason);
end $$;

-- Database clock, for correcting the phone's clock offset in the live timer.
create or replace function public.server_now() returns timestamptz
language sql stable as $$ select now(); $$;

-- Keep-alive / health check (no data returned).
create or replace function public.wm_ping() returns boolean
language sql stable as $$ select true; $$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema wm_private from public, anon, authenticated;

grant execute on function
  public.clock_in(uuid, text),
  public.clock_out(uuid, uuid),
  public.start_break(uuid),
  public.end_break(uuid),
  public.create_manual_shift(uuid, timestamptz, timestamptz, numeric, text, jsonb),
  public.update_shift(uuid, integer, timestamptz, timestamptz, numeric, text, jsonb, text),
  public.delete_shift(uuid, integer, text),
  public.create_invitation(text, integer),
  public.revoke_invitation(uuid),
  public.replace_recovery_codes(text[]),
  public.recovery_codes_remaining(),
  public.server_now()
to authenticated;

grant execute on function
  public.wm_prepare_registration(text, text, text),
  public.wm_setup_status(),
  public.wm_check_invitation(text),
  public.wm_set_recovery_codes(uuid, text[]),
  public.wm_consume_recovery_code(text, text),
  public.wm_ping()
to service_role;

-- Future objects created by migrations must not become reachable by default.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

-- Supabase Auth inserts users as supabase_auth_admin; let it run our triggers.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function wm_private.before_auth_user_insert() to supabase_auth_admin;
    grant execute on function wm_private.after_auth_user_insert() to supabase_auth_admin;
  end if;
end $$;
