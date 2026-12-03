-- New-device verification for players (tasks 4.2/4.3; account-security "Player
-- new-device email verification"; design decision 17).
--
-- The verify-device Edge Function authenticates the caller from their JWT, applies
-- CAPTCHA and per-IP limits, sends the email, and calls the service-only functions
-- below with the user and session taken from the verified token. All state changes
-- happen here, in SQL, so they are covered by pgTAP.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The session must exist and belong to the user (guards against stale tokens).
create or replace function app.session_belongs_to(p_user uuid, p_session uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.sessions s
    join public.profiles p on p.id = s.user_id
    where s.id = p_session and s.user_id = p_user and p.status = 'active')
$$;

create or replace function app.device_code_hash(p_session uuid, p_code text)
returns bytea
language sql
immutable
set search_path = ''
as $$ select extensions.digest(p_session::text || ':' || p_code, 'sha256') $$;

-- Uniform 6-digit code from 4 random bytes (bias below 1 in 4000).
create or replace function app.random_six_digits()
returns text
language sql
volatile
set search_path = ''
as $$
  select lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0')
$$;

revoke execute on function app.session_belongs_to(uuid, uuid), app.device_code_hash(uuid, text),
  app.random_six_digits() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Service-only functions (called by the verify-device Edge Function)
-- ---------------------------------------------------------------------------

-- Fast path: a device trust token issued earlier for this user verifies the session.
create or replace function public.device_trust_check(p_user uuid, p_session uuid, p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  device_id uuid;
begin
  if p_token is null or not app.session_belongs_to(p_user, p_session) then
    return false;
  end if;
  update public.trusted_devices set last_used_at = now()
  where user_id = p_user and token_hash = extensions.digest(p_token, 'sha256') and expires_at > now()
  returning id into device_id;
  if device_id is null then
    return false;
  end if;
  insert into public.verified_sessions (session_id, user_id, method)
  values (p_session, p_user, 'trusted_device') on conflict (session_id) do nothing;
  return true;
end;
$$;

-- Issues (or replaces) the session's 6-digit code. Returns the code once, with the
-- address and language for the email; only its hash is stored.
create or replace function public.device_code_issue(p_user uuid, p_session uuid)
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
  if exists (select 1 from public.verified_sessions where session_id = p_session) then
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

-- Checks a code. Success verifies the session and returns a new 90-day device trust
-- token (shown once). Failures are returned, not raised, so attempts are kept.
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
  values (p_session, p_user, 'email_code') on conflict (session_id) do nothing;
  insert into public.trusted_devices (user_id, token_hash, label)
  values (p_user, extensions.digest(trust_token, 'sha256'), left(nullif(btrim(p_label), ''), 80));
  return jsonb_build_object('ok', true, 'trust_token', trust_token);
end;
$$;

-- A session opened with an email one-time code (sign-up confirmation or password
-- reset) has already proved access to the mailbox, like the device code. The Edge
-- Function calls this when the JWT's amr shows such a sign-in; it verifies the session
-- and trusts the device.
create or replace function public.device_email_proof(p_user uuid, p_session uuid, p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trust_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if not app.session_belongs_to(p_user, p_session) then
    return jsonb_build_object('ok', false, 'error', 'invalid_session');
  end if;
  insert into public.verified_sessions (session_id, user_id, method)
  values (p_session, p_user, 'email_code') on conflict (session_id) do nothing;
  delete from public.device_codes where session_id = p_session;
  insert into public.trusted_devices (user_id, token_hash, label)
  values (p_user, extensions.digest(trust_token, 'sha256'), left(nullif(btrim(p_label), ''), 80));
  return jsonb_build_object('ok', true, 'trust_token', trust_token);
end;
$$;

-- Per-IP limits in the Edge Function use the same counters (the key holds a hash).
create or replace function public.service_rate_limit(p_key text, p_max int, p_window_seconds int)
returns boolean
language sql
security definer
set search_path = ''
as $$ select app.rate_limit(p_key, p_max, make_interval(secs => p_window_seconds)) $$;

revoke execute on function
  public.device_email_proof(uuid, uuid, text),
  public.device_trust_check(uuid, uuid, text), public.device_code_issue(uuid, uuid),
  public.device_code_verify(uuid, uuid, text, text), public.service_rate_limit(text, int, int)
  from public, anon, authenticated;
grant execute on function
  public.device_email_proof(uuid, uuid, text),
  public.device_trust_check(uuid, uuid, text), public.device_code_issue(uuid, uuid),
  public.device_code_verify(uuid, uuid, text, text), public.service_rate_limit(text, int, int)
  to service_role;

-- ---------------------------------------------------------------------------
-- For the app: is this session verified? (Callable before verification.)
-- ---------------------------------------------------------------------------
create or replace function public.my_session_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'verified', app.session_verified(),
    'active', app.is_active(),
    'aal', coalesce(auth.jwt() ->> 'aal', 'aal1'));
end;
$$;
revoke execute on function public.my_session_status() from public, anon;
grant execute on function public.my_session_status() to authenticated;
