-- Authenticator (TOTP) brute-force protection (task 4.5; account-security "Second factor
-- at every staff sign-in"; decision recorded in design.md, "MFA attempt limits").
--
-- Supabase Auth only exposes a per-attempt hook on the Teams plan. On Free/Pro:
-- 1. The back-office records each wrong code (mfa_record_failure) and refuses to try
--    again for 15 minutes after 5 failures (mfa_lock_status).
-- 2. Someone holding a password could still call Supabase Auth directly. Auth records
--    each challenge (not each wrong code; one challenge accepts codes until it expires),
--    and the back-office reuses one challenge per sign-in. So many unverified challenges
--    on one account within an hour mean direct calls: the account's sessions are
--    revoked, the account is suspended (the last active admin only loses its sessions,
--    so the club keeps one way in), and a security audit entry is written.

insert into public.settings (key, kind, value, min_value, max_value, is_public) values
  ('security.mfa_challenges_per_hour', 'integer', '6', 3, 100, false)
on conflict (key) do nothing;

create table public.mfa_failures (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users (id) on delete cascade,
  failed_at timestamptz not null default now()
);
create index mfa_failures_user_idx on public.mfa_failures (user_id, failed_at desc);
alter table public.mfa_failures enable row level security;
revoke all on public.mfa_failures from anon, authenticated;

-- Until when the caller's authenticator attempts are locked (null when not locked).
create or replace function app.mfa_locked_until(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) >= 5 then max(failed_at) + interval '15 minutes' end
  from public.mfa_failures
  where user_id = p_user and failed_at > now() - interval '15 minutes'
$$;

create or replace function public.mfa_lock_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select jsonb_build_object('locked_until', app.mfa_locked_until(auth.uid())) $$;

-- Records a wrong code entered in the back-office; the 5th within 15 minutes locks.
create or replace function public.mfa_record_failure()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  locked timestamptz;
begin
  if me is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  insert into public.mfa_failures (user_id) values (me);
  locked := app.mfa_locked_until(me);
  if locked is not null and (select count(*) from public.mfa_failures
                             where user_id = me and failed_at > now() - interval '15 minutes') = 5 then
    perform audit.write('mfa.locked', me, null, me::text, null,
                        jsonb_build_object('locked_until', locked), 'security');
  end if;
  return jsonb_build_object('locked_until', locked);
end;
$$;

-- After a successful second factor: forget the failures.
create or replace function public.mfa_record_success()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  delete from public.mfa_failures where user_id = auth.uid();
end;
$$;

-- Watches challenges created directly against Supabase Auth (see the header).
create or replace function app.mfa_challenge_watch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
  open_challenges int;
  limit_per_hour int := coalesce(app.setting_int('security.mfa_challenges_per_hour'), 6);
  suspended boolean := false;
begin
  select user_id into owner from auth.mfa_factors where id = new.factor_id;
  select count(*) into open_challenges
  from auth.mfa_challenges c join auth.mfa_factors f on f.id = c.factor_id
  where f.user_id = owner and c.verified_at is null and c.created_at > now() - interval '1 hour';
  if open_challenges < limit_per_hour then
    return null;
  end if;

  delete from auth.sessions where user_id = owner;
  begin
    update public.profiles set status = 'suspended' where id = owner and status = 'active';
    suspended := found;
  exception when raise_exception then
    -- The last active admin keeps the account (sessions are revoked all the same).
    suspended := false;
  end;
  perform audit.write('mfa.challenge_flood', null, null, owner::text, null,
                      jsonb_build_object('open_challenges', open_challenges, 'suspended', suspended), 'security');
  return null;
end;
$$;

create trigger mfa_challenges_watch after insert on auth.mfa_challenges
  for each row execute function app.mfa_challenge_watch();

revoke execute on function app.mfa_locked_until(uuid), app.mfa_challenge_watch() from public, anon, authenticated;
revoke execute on function public.mfa_lock_status(), public.mfa_record_failure(), public.mfa_record_success()
  from public, anon;
grant execute on function public.mfa_lock_status(), public.mfa_record_failure(), public.mfa_record_success()
  to authenticated;

-- Housekeeping with the other security rows.
create or replace function app.purge_expired_mfa_failures(p_now timestamptz default now())
returns void
language sql
security definer
set search_path = ''
as $$ delete from public.mfa_failures where failed_at < p_now - interval '1 day' $$;
revoke execute on function app.purge_expired_mfa_failures(timestamptz) from public, anon, authenticated;
select cron.schedule('purge-mfa-failures', '41 * * * *', 'select app.purge_expired_mfa_failures()');
