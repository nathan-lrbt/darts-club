-- Accounts, roles and the access helpers every policy builds on
-- (tasks 3.1–3.3; design decisions 3 and 17).

grant usage on schema app to supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('player', 'staff', 'admin');
create type public.account_status as enum ('active', 'suspended');

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user, created by trigger at sign-up)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  first_name        text not null check (char_length(btrim(first_name)) between 1 and 80),
  last_name         text not null check (char_length(btrim(last_name)) between 1 and 80),
  nickname          text check (nickname ~ '^[[:alnum:] ._''-]{2,24}$'),
  avatar_path       text check (char_length(avatar_path) <= 300),
  birthdate         date not null check (birthdate > date '1900-01-01'),
  phone             text check (phone ~ '^\+?[0-9 ]{6,20}$'),
  language          text not null default 'fr' check (language in ('fr', 'en')),
  role              public.user_role not null default 'player',
  status            public.account_status not null default 'active',
  terms_version     text not null check (char_length(terms_version) between 1 and 40),
  privacy_version   text not null check (char_length(privacy_version) between 1 and 40),
  terms_accepted_at timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.profiles is 'Personal account data; role and status are the source of truth for access.';

create unique index profiles_nickname_unique on public.profiles (lower(nickname)) where nickname is not null;
create index profiles_role_idx on public.profiles (role) where role <> 'player';

alter table public.profiles enable row level security;

-- Supabase grants everything on new public tables to the API roles: take it back
-- and grant only what policies are written for.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
-- Players may edit these columns only: never birthdate, role, status or terms.
grant update (first_name, last_name, nickname, avatar_path, phone, language) on public.profiles to authenticated;
grant select on public.profiles to supabase_auth_admin;

-- updated_at maintenance
create or replace function app.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Sessions verified by the new-device email code (written by the verify-device
-- function with the service role; rows disappear with the session).
-- ---------------------------------------------------------------------------
create table public.verified_sessions (
  session_id  uuid primary key references auth.sessions (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  method      text not null check (method in ('email_code', 'trusted_device')),
  verified_at timestamptz not null default now()
);
create index verified_sessions_user_idx on public.verified_sessions (user_id);
alter table public.verified_sessions enable row level security;
revoke all on public.verified_sessions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Access helpers (read the JWT claims set by the access-token hook)
-- ---------------------------------------------------------------------------
create or replace function app.is_active()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'app_status', '') = 'active'
$$;

-- Staff or admin, in an active account, whose session passed the authenticator (aal2).
create or replace function app.is_staff()
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.is_active()
     and coalesce(auth.jwt() ->> 'app_role', '') in ('staff', 'admin')
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;

-- Admin in an active account whose session passed the authenticator (aal2).
create or replace function app.is_admin()
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.is_active()
     and coalesce(auth.jwt() ->> 'app_role', '') = 'admin'
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;

-- The session completed its second step: authenticator (aal2) or new-device email code.
-- SECURITY DEFINER to read verified_sessions, which API roles cannot see; it only ever
-- looks up the caller's own session.
create or replace function app.session_verified()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and app.is_active()
     and (
       coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
       or exists (
         select 1
         from public.verified_sessions v
         where v.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
           and v.user_id = auth.uid()
       )
     )
$$;

revoke execute on function app.is_active(), app.is_staff(), app.is_admin(), app.session_verified() from public;
grant execute on function app.is_active(), app.is_staff(), app.is_admin(), app.session_verified()
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Auth hooks
-- ---------------------------------------------------------------------------

-- Before a user is created: required sign-up fields and accepted terms.
-- Error messages are stable codes that the apps translate.
create or replace function app.before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  meta jsonb := coalesce(event -> 'user' -> 'user_metadata', event -> 'user' -> 'raw_user_meta_data', '{}'::jsonb);
  birth date;
begin
  if coalesce(btrim(meta ->> 'terms_version'), '') = '' or coalesce(btrim(meta ->> 'privacy_version'), '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'terms_not_accepted'));
  end if;
  if coalesce(btrim(meta ->> 'first_name'), '') = '' or coalesce(btrim(meta ->> 'last_name'), '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'name_required'));
  end if;
  begin
    birth := (meta ->> 'birthdate')::date;
  exception when others then
    birth := null;
  end;
  if birth is null or birth > current_date then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'birthdate_required'));
  end if;
  return '{}'::jsonb;
end;
$$;

-- Copies role and status into the JWT. Suspended accounts get no token.
create or replace function app.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  p_role public.user_role;
  p_status public.account_status;
begin
  select role, status into p_role, p_status
  from public.profiles
  where id = (event ->> 'user_id')::uuid;

  if p_status = 'suspended' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'account_suspended'));
  end if;

  claims := claims
    || jsonb_build_object('app_role', coalesce(p_role, 'player')::text,
                          'app_status', coalesce(p_status, 'active')::text);
  return jsonb_build_object('claims', claims);
end;
$$;

revoke execute on function app.before_user_created(jsonb), app.custom_access_token_hook(jsonb)
  from public, anon, authenticated;
grant execute on function app.before_user_created(jsonb), app.custom_access_token_hook(jsonb)
  to supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- Profile creation at sign-up
-- ---------------------------------------------------------------------------
create or replace function app.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, first_name, last_name, nickname, birthdate, phone, language,
                               terms_version, privacy_version)
  values (
    new.id,
    btrim(meta ->> 'first_name'),
    btrim(meta ->> 'last_name'),
    nullif(btrim(meta ->> 'nickname'), ''),
    (meta ->> 'birthdate')::date,
    nullif(btrim(meta ->> 'phone'), ''),
    case when meta ->> 'language' = 'en' then 'en' else 'fr' end,
    meta ->> 'terms_version',
    meta ->> 'privacy_version'
  );
  return new;
end;
$$;
revoke execute on function app.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.handle_new_user();

-- ---------------------------------------------------------------------------
-- The last active admin can be neither demoted, suspended nor deleted.
-- ---------------------------------------------------------------------------
create or replace function app.protect_last_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role = 'admin' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'admin' or new.status <> 'active')
     and not exists (
       select 1 from public.profiles
       where role = 'admin' and status = 'active' and id <> old.id
     )
  then
    raise exception 'last_admin' using errcode = 'P0001',
      hint = 'Promote another admin first.';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger profiles_protect_last_admin
  before update of role, status or delete on public.profiles
  for each row execute function app.protect_last_admin();

-- ---------------------------------------------------------------------------
-- Row-level security on profiles
-- ---------------------------------------------------------------------------
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) and (select app.session_verified()));

create policy profiles_select_staff on public.profiles
  for select to authenticated
  using ((select app.is_staff()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select app.session_verified()))
  with check (id = (select auth.uid()) and (select app.session_verified()));

-- The access-token hook runs as supabase_auth_admin and reads role and status.
create policy profiles_auth_admin_read on public.profiles
  for select to supabase_auth_admin
  using (true);

-- ---------------------------------------------------------------------------
-- What players may see of each other: nickname and avatar only.
-- Runs with the owner's rights (bypassing profiles RLS) but returns nothing
-- unless the caller's session is verified.
-- ---------------------------------------------------------------------------
create view public.player_directory
with (security_barrier = true)
as
  select p.id, p.nickname, p.avatar_path
  from public.profiles p
  where p.status = 'active' and (select app.session_verified());

revoke all on public.player_directory from anon, authenticated;
grant select on public.player_directory to authenticated;
