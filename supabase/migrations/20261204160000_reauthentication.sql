-- Re-authentication for sensitive actions (task 4.6; account-security "Re-authentication
-- for sensitive actions"; design decision 17).
--
-- A session is "recently authenticated" when, in this same session, the password was
-- entered and the second factor passed within the last 5 minutes:
-- - the password time comes from Auth's own record of the session's sign-in methods
--   (auth.mfa_amr_claims), never from client input;
-- - the second factor is the authenticator (amr 'totp', same table) or a fresh email
--   code (verified_sessions, method 'email_code', refreshed by a re-auth code).
-- Re-authenticating means signing in again with the password (a new session), then the
-- second factor. Our own sensitive RPCs refuse stale sessions with 'reauth_required'.
--
-- Email, password and authenticator changes go straight to Supabase Auth. There the
-- backstop is Auth's own rules (current password for a password change, confirmation
-- by both addresses for an email change, aal2 to change factors), the apps run the
-- re-authentication first, and every factor added or removed is audited below.

-- ---------------------------------------------------------------------------
-- Freshness
-- ---------------------------------------------------------------------------
create or replace function app.recent_auth_at(p_session uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  -- Both are required (least() alone would ignore a missing one).
  select case when pw.at is not null and second.at is not null then least(pw.at, second.at) end
  from (select max(updated_at) as at from auth.mfa_amr_claims
        where session_id = p_session and authentication_method = 'password') pw,
       (select greatest(
          (select max(updated_at) from auth.mfa_amr_claims
           where session_id = p_session and authentication_method = 'totp'),
          (select verified_at from public.verified_sessions
           where session_id = p_session and method = 'email_code')) as at) second
$$;

-- Until when the caller's session counts as recently authenticated (null: it does not).
create or replace function app.reauth_fresh_until()
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  at timestamptz;
begin
  if session is null or auth.uid() is null
     or not exists (select 1 from auth.sessions where id = session and user_id = auth.uid()) then
    return null;
  end if;
  at := app.recent_auth_at(session);
  return case when at > now() - interval '5 minutes' then at + interval '5 minutes' end;
end;
$$;

create or replace function app.require_recent_auth()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.reauth_fresh_until() is null then
    raise exception 'reauth_required' using errcode = '42501',
      hint = 'Enter your password and second factor again.';
  end if;
end;
$$;

create or replace function public.my_reauth_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select jsonb_build_object('fresh_until', app.reauth_fresh_until()) $$;

revoke execute on function app.recent_auth_at(uuid), app.reauth_fresh_until(), app.require_recent_auth()
  from public, anon, authenticated;
revoke execute on function public.my_reauth_status() from public, anon;
grant execute on function public.my_reauth_status() to authenticated;

-- After re-authenticating, the previous session of the same account can be ended.
create or replace function public.end_my_other_session(p_session uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  delete from auth.sessions
  where id = p_session and user_id = auth.uid()
    and id is distinct from nullif(auth.jwt() ->> 'session_id', '')::uuid;
end;
$$;
revoke execute on function public.end_my_other_session(uuid) from public, anon;
grant execute on function public.end_my_other_session(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Re-authentication by email code (players without an authenticator)
-- ---------------------------------------------------------------------------
-- p_reauth: issue a code even if the session is already verified (by device trust).
drop function public.device_code_issue(uuid, uuid);
create function public.device_code_issue(p_user uuid, p_session uuid, p_reauth boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  code text := app.random_six_digits();
  recipient text;
  lang text;
begin
  if not app.session_belongs_to(p_user, p_session) then
    return jsonb_build_object('ok', false, 'error', 'invalid_session');
  end if;
  if not p_reauth and exists (select 1 from public.verified_sessions where session_id = p_session) then
    return jsonb_build_object('ok', true, 'status', 'verified');
  end if;
  if not app.rate_limit('device_code_issue:' || p_user, 5, interval '1 hour') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  select u.email, p.language into recipient, lang
  from auth.users u join public.profiles p on p.id = u.id where u.id = p_user;

  insert into public.device_codes (session_id, user_id, code_hash)
  values (p_session, p_user, app.device_code_hash(p_session, code))
  on conflict (session_id) do update
    set code_hash = excluded.code_hash, attempts = 0, created_at = now(),
        expires_at = now() + interval '10 minutes';
  return jsonb_build_object('ok', true, 'status', 'code_sent', 'code', code, 'email', recipient, 'language', lang);
end;
$$;
revoke execute on function public.device_code_issue(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.device_code_issue(uuid, uuid, boolean) to service_role;

-- A correct code now also refreshes an already verified session (re-authentication).
create or replace function public.device_code_verify(p_user uuid, p_session uuid, p_code text, p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pending public.device_codes;
  trust_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if not app.session_belongs_to(p_user, p_session) then
    return jsonb_build_object('ok', false, 'error', 'invalid_session');
  end if;
  select * into pending from public.device_codes where session_id = p_session and user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_code');
  end if;
  if pending.expires_at <= now() then
    delete from public.device_codes where session_id = p_session;
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if pending.attempts >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or app.device_code_hash(p_session, p_code) <> pending.code_hash then
    update public.device_codes set attempts = attempts + 1 where session_id = p_session;
    if pending.attempts + 1 >= 5 then
      perform audit.write('device_code.locked', p_user, null, p_session::text, null, null, 'security');
      return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
    end if;
    return jsonb_build_object('ok', false, 'error', 'invalid', 'attempts_left', 4 - pending.attempts);
  end if;

  delete from public.device_codes where session_id = p_session;
  insert into public.verified_sessions (session_id, user_id, method)
  values (p_session, p_user, 'email_code')
  on conflict (session_id) do update set method = 'email_code', verified_at = now();
  insert into public.trusted_devices (user_id, token_hash, label)
  values (p_user, extensions.digest(trust_token, 'sha256'), left(nullif(btrim(p_label), ''), 80));
  return jsonb_build_object('ok', true, 'trust_token', trust_token);
end;
$$;

-- ---------------------------------------------------------------------------
-- Gated admin actions
-- ---------------------------------------------------------------------------
create or replace function public.admin_register_display_device(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  device_key text := encode(extensions.gen_random_bytes(32), 'hex');
  new_id uuid;
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  insert into public.display_devices (name, key_hash, created_by)
  values (p_name, extensions.digest(device_key, 'sha256'), auth.uid())
  returning id into new_id;
  perform audit.write('display_device.register', auth.uid(), null, new_id::text, null,
                      jsonb_build_object('name', p_name), 'security');
  return jsonb_build_object('id', new_id, 'device_key', device_key);
end;
$$;

create or replace function public.admin_revoke_display_device(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  update public.display_devices set revoked_at = now() where id = p_id and revoked_at is null;
  if not found then
    raise exception 'unknown_device' using errcode = '22023';
  end if;
  perform audit.write('display_device.revoke', auth.uid(), null, p_id::text, null, null, 'security');
end;
$$;

-- Role changes. The member's sessions end, so new tokens carry the new role.
create or replace function public.admin_set_role(p_user uuid, p_role public.user_role, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_role public.user_role;
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  if nullif(btrim(p_reason), '') is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select role into old_role from public.profiles where id = p_user for update;
  if not found then
    raise exception 'user_not_found' using errcode = '22023';
  end if;
  if old_role = p_role then
    return;
  end if;
  update public.profiles set role = p_role where id = p_user;
  delete from auth.sessions where user_id = p_user;
  perform audit.write('profile.role', auth.uid(), null, p_user::text,
                      jsonb_build_object('role', old_role),
                      jsonb_build_object('role', p_role, 'reason', p_reason), 'security');
end;
$$;

-- Suspension and reactivation (for example after an authenticator-code flood).
create or replace function public.admin_set_status(p_user uuid, p_status public.account_status, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_status public.account_status;
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  if nullif(btrim(p_reason), '') is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select status into old_status from public.profiles where id = p_user for update;
  if not found then
    raise exception 'user_not_found' using errcode = '22023';
  end if;
  if old_status = p_status then
    return;
  end if;
  update public.profiles set status = p_status where id = p_user;
  if p_status = 'suspended' then
    delete from auth.sessions where user_id = p_user;
  else
    delete from public.mfa_failures where user_id = p_user;
  end if;
  perform audit.write('profile.status', auth.uid(), null, p_user::text,
                      jsonb_build_object('status', old_status),
                      jsonb_build_object('status', p_status, 'reason', p_reason), 'security');
end;
$$;

revoke execute on function public.admin_set_role(uuid, public.user_role, text),
  public.admin_set_status(uuid, public.account_status, text) from public, anon;
grant execute on function public.admin_set_role(uuid, public.user_role, text),
  public.admin_set_status(uuid, public.account_status, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Audit of authenticator changes made through Supabase Auth
-- ---------------------------------------------------------------------------
-- Never raises: Auth's own request must not fail because of the audit.
create or replace function app.mfa_factor_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := coalesce(new.user_id, old.user_id);
  event text;
  fresh boolean;
begin
  if tg_op = 'UPDATE' and old.status::text <> 'verified' and new.status::text = 'verified' then
    event := 'mfa.factor_added';
  elsif tg_op = 'DELETE' and old.status::text = 'verified' then
    event := 'mfa.factor_removed';
  else
    return null;
  end if;
  begin
    select exists (
      select 1 from auth.sessions s
      where s.user_id = owner and app.recent_auth_at(s.id) > now() - interval '5 minutes')
    into fresh;
    perform audit.write(event, owner, null, owner::text, null,
      jsonb_build_object('factor_type', coalesce(new.factor_type, old.factor_type)::text,
                         'friendly_name', coalesce(new.friendly_name, old.friendly_name),
                         'recent_reauth', fresh), 'security');
  exception when others then
    raise warning 'mfa_factor_audit failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke execute on function app.mfa_factor_audit() from public, anon, authenticated;

create trigger mfa_factors_audit after update of status or delete on auth.mfa_factors
  for each row execute function app.mfa_factor_audit();
