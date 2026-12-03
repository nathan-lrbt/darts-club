-- Venue check-in (task 6.1).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(41);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
create function tests.login(uid uuid, p_aal text default 'aal1', p_verified boolean default true)
returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.fresh_auth() returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  select gen_random_uuid(), (current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid, now(), now(), m
  from unnest(array['password', 'totp']) m
$$;
create function tests.anon() returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
end $$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test') as pia \gset
select tests.create_user('max@example.test') as max \gset
select tests.create_user('lou@example.test') as lou \gset

-- Open all day today (and closed yesterday, so no after-midnight window applies).
delete from public.opening_exceptions;
insert into public.opening_exceptions (day, closed) values ((now() at time zone 'Europe/Zurich')::date - 1, true);
insert into public.opening_exceptions (day, closed, opens, closes)
values ((now() at time zone 'Europe/Zurich')::date, false, '00:00', '23:59:59.999999');

-- ---------------------------------------------------------------------------
-- Display devices
-- ---------------------------------------------------------------------------
select tests.login(:'ada', 'aal2');
select tests.fresh_auth();
select public.admin_register_display_device('Bar screen') as reg \gset
select public.admin_register_display_device('Old screen') as reg_old \gset
select public.admin_revoke_display_device((:'reg_old'::jsonb ->> 'id')::uuid);
select throws_ok($$ select public.admin_revoke_display_device(gen_random_uuid()) $$, '22023', 'unknown_device',
  'admin_revoke_display_device: an unknown device is rejected');
select results_eq('select name from public.display_devices order by name', array['Bar screen', 'Old screen'],
  'display_devices_select_admin: admins list displays');
select throws_ok('select key_hash from public.display_devices', '42501', null, 'device key hashes are never readable');
set local role postgres;
select ok(length(:'reg'::jsonb ->> 'device_key') = 64, 'admin_register_display_device returns a 256-bit key once');
select is((select key_hash from public.display_devices where name = 'Bar screen'),
  extensions.digest(:'reg'::jsonb ->> 'device_key', 'sha256'), 'only the key''s hash is stored');
select ok(exists(select 1 from audit.entries where event = 'display_devices.insert'), 'display registration is audited');

select tests.login(:'sam', 'aal2');
select throws_ok($$ select public.admin_register_display_device('Rogue') $$, '42501', 'not_authorized',
  'staff cannot register a display');
select is_empty('select 1 from public.display_devices', 'staff do not see display devices');
select tests.login(:'pia');
select throws_ok($$ select public.admin_register_display_device('Rogue') $$, '42501', 'not_authorized',
  'players cannot register a display');

-- ---------------------------------------------------------------------------
-- get_checkin_token (display page, not signed in)
-- ---------------------------------------------------------------------------
select tests.anon();
select (public.get_checkin_token(:'reg'::jsonb ->> 'device_key')) as display \gset
select ok((:'display'::jsonb ->> 'token') ~ '^dcv1\.[0-9]+\.[A-Za-z0-9_-]{43}$',
  'get_checkin_token: a registered display gets the current code');
select is((:'display'::jsonb ->> 'rotation_seconds')::int, 60, 'the code rotates every 60 s by default');
select throws_ok(format($$ select public.get_checkin_token(%L) $$, :'reg_old'::jsonb ->> 'device_key'),
  '42501', 'not_authorized', 'a revoked display gets no code');
select throws_ok($$ select public.get_checkin_token('0000') $$, '42501', 'not_authorized',
  'an unregistered device gets no code');
select throws_ok($$ select public.get_checkin_token(null) $$, '42501', 'not_authorized', 'a missing key gets no code');
set local role postgres;
select isnt((select last_seen_at from public.display_devices where name = 'Bar screen'), null,
  'the display''s last activity is recorded');

-- Tokens for other windows, signed by the server.
select app.sign_checkin_token(app.checkin_window() - 1) as prev_token \gset
select app.sign_checkin_token(app.checkin_window() - 2) as stale_token \gset
select is(:'display'::jsonb ->> 'token', app.sign_checkin_token(app.checkin_window()),
  'checkin_window and sign_checkin_token produce the displayed code');

-- ---------------------------------------------------------------------------
-- check_in (players) and app.record_visit
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select is(public.check_in(:'display'::jsonb ->> 'token') ->> 'status', 'checked_in', 'check_in: a valid scan records a visit');
select is(public.check_in(:'display'::jsonb ->> 'token') ->> 'status', 'already_checked_in',
  'a second scan the same day adds no visit');
select results_eq('select count(*)::int from public.visits', array[1], 'visits_select_own: the player sees their one visit');

select tests.login(:'max');
select is(public.check_in(:'prev_token') ->> 'status', 'checked_in', 'the previous code is accepted (grace period)');
select tests.login(:'lou');
select is(public.check_in(:'stale_token') ->> 'error', 'expired', 'an older code is refused');
select is(public.check_in(left(:'display'::jsonb ->> 'token', -3) || 'AAA') ->> 'error', 'invalid',
  'a forged signature is refused');
select is(public.check_in('dcv1.123') ->> 'error', 'invalid', 'a malformed code is refused');
select is(public.check_in(null) ->> 'error', 'invalid', 'a missing code is refused');
select is_empty('select 1 from public.visits', 'refused scans record no visit');

-- Closed club
set local role postgres;
update public.opening_exceptions set closed = true, opens = null, closes = null
where day = (now() at time zone 'Europe/Zurich')::date;
select tests.login(:'lou');
select is(public.check_in(:'display'::jsonb ->> 'token') ->> 'error', 'closed', 'check-in is refused while the club is closed');
set local role postgres;
update public.opening_exceptions set closed = false, opens = '00:00', closes = '23:59:59.999999'
where day = (now() at time zone 'Europe/Zurich')::date;

-- Visits per day setting
update public.settings set value = '2' where key = 'visits.per_day';
select tests.login(:'pia');
select is(public.check_in(:'display'::jsonb ->> 'token') ->> 'status', 'checked_in', 'with 2 visits per day, a second visit counts');
set local role postgres;
update public.settings set value = '1' where key = 'visits.per_day';

-- Suspended account (stale token still says active)
update public.profiles set status = 'suspended' where id = :'lou';
select tests.login(:'lou');
select is(public.check_in(:'display'::jsonb ->> 'token') ->> 'error', 'invalid', 'a suspended account cannot check in');
set local role postgres;
update public.profiles set status = 'active' where id = :'lou';

-- Rate limit: 10 scans a minute
select tests.login(:'max');
select results_eq($$ select count(*)::int from generate_series(1, 12) g
                     where public.check_in('dcv1.1.x') ->> 'error' = 'rate_limited' $$,
  array[3], 'check-in scans are rate-limited to 10 a minute (this player already used one)');

-- Refused callers
select tests.login(:'pia', 'aal1', false);
select throws_ok($$ select public.check_in('x') $$, '42501', 'not_authorized', 'an unverified session cannot check in');
select is_empty('select 1 from public.visits', 'an unverified session sees no visits');
select tests.anon();
select throws_ok($$ select public.check_in('x') $$, '42501', null, 'anonymous callers cannot check in');

-- ---------------------------------------------------------------------------
-- staff_check_in
-- ---------------------------------------------------------------------------
set local role postgres;
select app.sign_player_token(:'lou', floor(extract(epoch from now()))::bigint) as lou_qr \gset
select tests.login(:'pia');
select throws_ok(format($$ select public.staff_check_in(%L) $$, :'lou_qr'), '42501', 'not_authorized',
  'a player cannot check another player in');
select tests.login(:'sam', 'aal1');
select throws_ok(format($$ select public.staff_check_in(%L) $$, :'lou_qr'), '42501', 'not_authorized',
  'staff without the second factor cannot check players in');
select tests.login(:'sam', 'aal2');
select is(public.staff_check_in(:'lou_qr') ->> 'status', 'checked_in', 'staff_check_in: staff check a player in from their QR code');
select is(public.staff_check_in('dcp1.bad') ->> 'error', 'invalid', 'an invalid player code is refused');
select results_eq(format($$ select method, staff_id from public.visits where player_id = %L $$, :'lou'),
  format($$ values ('staff'::text, %L::uuid) $$, :'sam'), 'the manual visit records the staff author');
select ok((select count(*) >= 3 from public.visits), 'visits_select_staff: staff see every visit');

-- app.is_checked_in
set local role postgres;
select ok(app.is_checked_in(:'pia') and not app.is_checked_in(:'ada'), 'is_checked_in reflects today''s visits');
select ok(not has_function_privilege('authenticated', 'app.record_visit(uuid, text, uuid)', 'execute'),
  'API users cannot record visits directly');
select policies_are('public', 'visits', array['visits_select_own', 'visits_select_staff'], 'visits policies');

select * from finish();
rollback;
