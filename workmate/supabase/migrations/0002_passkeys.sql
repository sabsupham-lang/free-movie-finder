-- WORKMATE: passwordless sign-in with passkeys (Face ID / Touch ID).
-- Passkey public keys and one-time WebAuthn challenges live in the private
-- schema. Only the server (service role) can read or write them, through the
-- functions below. A signed-in user can list and remove their own passkeys.

create table wm_private.passkeys (
  id text primary key,                         -- credential id (base64url)
  user_id uuid not null references auth.users (id) on delete cascade,
  public_key text not null,                    -- COSE public key (base64url)
  counter bigint not null default 0 check (counter >= 0),
  transports text[] not null default '{}',
  device_name text not null default 'Passkey' check (length(device_name) <= 60),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkeys_user_idx on wm_private.passkeys (user_id);

create table wm_private.webauthn_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null,
  purpose text not null check (purpose in ('register', 'login', 'add')),
  user_id uuid references auth.users (id) on delete cascade,
  payload jsonb not null default '{}',
  expires_at timestamptz not null default now() + interval '5 minutes'
);

alter table wm_private.passkeys enable row level security;
alter table wm_private.webauthn_challenges enable row level security;
revoke all on wm_private.passkeys, wm_private.webauthn_challenges from public, anon, authenticated;

-- ---------------------------------------------------------------- server-only

create or replace function public.wm_challenge_put(p_challenge text, p_purpose text, p_user_id uuid, p_payload jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  delete from wm_private.webauthn_challenges where expires_at < now();
  if (select count(*) from wm_private.webauthn_challenges) > 500 then
    raise exception 'TOO_MANY_PENDING' using errcode = '53400';
  end if;
  insert into wm_private.webauthn_challenges (challenge, purpose, user_id, payload)
  values (p_challenge, p_purpose, p_user_id, coalesce(p_payload, '{}'))
  returning id into cid;
  return cid;
end $$;

-- Returns the challenge once and deletes it (single use).
create or replace function public.wm_challenge_take(p_id uuid, p_purpose text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r wm_private.webauthn_challenges;
begin
  delete from wm_private.webauthn_challenges
   where id = p_id and purpose = p_purpose
  returning * into r;
  if not found or r.expires_at < now() then
    return null;
  end if;
  return jsonb_build_object('challenge', r.challenge, 'user_id', r.user_id, 'payload', r.payload);
end $$;

create or replace function public.wm_passkey_add(p_user_id uuid, p_id text, p_public_key text, p_counter bigint, p_transports text[], p_device_name text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from wm_private.passkeys where user_id = p_user_id) >= 10 then
    raise exception 'TOO_MANY_PASSKEYS' using errcode = '53400';
  end if;
  insert into wm_private.passkeys (id, user_id, public_key, counter, transports, device_name)
  values (p_id, p_user_id, p_public_key, greatest(p_counter, 0), coalesce(p_transports, '{}'), left(coalesce(nullif(trim(p_device_name), ''), 'Passkey'), 60));
end $$;

create or replace function public.wm_passkey_get(p_id text)
returns jsonb
language sql security definer stable set search_path = '' as $$
  select jsonb_build_object('user_id', p.user_id, 'public_key', p.public_key, 'counter', p.counter, 'transports', p.transports, 'email', u.email)
    from wm_private.passkeys p join auth.users u on u.id = p.user_id
   where p.id = p_id;
$$;

create or replace function public.wm_passkey_touch(p_id text, p_counter bigint)
returns void
language sql security definer set search_path = '' as $$
  update wm_private.passkeys set counter = greatest(counter, p_counter), last_used_at = now() where id = p_id;
$$;

create or replace function public.wm_passkey_ids(p_user_id uuid)
returns text[]
language sql security definer stable set search_path = '' as $$
  select coalesce(array_agg(id), '{}') from wm_private.passkeys where user_id = p_user_id;
$$;

-- ---------------------------------------------------------------- signed-in user

create or replace function public.list_passkeys()
returns table (id text, device_name text, created_at timestamptz, last_used_at timestamptz)
language sql security definer stable set search_path = '' as $$
  select p.id, p.device_name, p.created_at, p.last_used_at
    from wm_private.passkeys p
   where p.user_id = (select auth.uid())
   order by p.created_at;
$$;

create or replace function public.delete_passkey(p_id text)
returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := wm_private.require_uid();
begin
  if (select count(*) from wm_private.passkeys where user_id = uid) <= 1 then
    raise exception 'LAST_PASSKEY' using errcode = '42501';
  end if;
  delete from wm_private.passkeys where id = p_id and user_id = uid;
end $$;

revoke all on function
  public.wm_challenge_put(text, text, uuid, jsonb),
  public.wm_challenge_take(uuid, text),
  public.wm_passkey_add(uuid, text, text, bigint, text[], text),
  public.wm_passkey_get(text),
  public.wm_passkey_touch(text, bigint),
  public.wm_passkey_ids(uuid),
  public.list_passkeys(),
  public.delete_passkey(text)
from public, anon, authenticated;

grant execute on function
  public.wm_challenge_put(text, text, uuid, jsonb),
  public.wm_challenge_take(uuid, text),
  public.wm_passkey_add(uuid, text, text, bigint, text[], text),
  public.wm_passkey_get(text),
  public.wm_passkey_touch(text, bigint),
  public.wm_passkey_ids(uuid)
to service_role;

grant execute on function public.list_passkeys(), public.delete_passkey(text) to authenticated;
