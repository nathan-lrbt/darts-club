-- Device trust, email codes and rate limits (task 4.1).
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

create schema tests;
create function tests.create_user(p_email text) returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
  return uid;
end $$;
create function tests.login(uid uuid, p_verified boolean default true) returns uuid language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  set local role postgres;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, 'aal1');
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', 'aal1', 'session_id', sid, 'app_role', 'player', 'app_status', 'active')::text, true);
  set local role authenticated;
  return sid;
end $$;
create function tests.logout() returns void language plpgsql as $$
begin set local role postgres; perform set_config('request.jwt.claims', '', true); end $$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.create_user('pia@example.test') as pia \gset
select tests.create_user('max@example.test') as max \gset
insert into public.trusted_devices (user_id, token_hash, label)
values (:'pia', sha256('pia-token'), 'Pia phone'), (:'max', sha256('max-token'), 'Max phone');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
select has_table('public', 'trusted_devices', 'trusted_devices exists');
select has_table('public', 'device_codes', 'device_codes exists');
select has_table('public', 'rate_limits', 'rate_limits exists');
select throws_ok($$ insert into public.trusted_devices (user_id, token_hash) values (gen_random_uuid(), '\x01') $$,
  '23514', null, 'token hashes must be 32 bytes');
select is((select expires_at::date from public.trusted_devices where label = 'Pia phone'),
  (now() + interval '90 days')::date, 'device trust lasts 90 days by default');

-- ---------------------------------------------------------------------------
-- trusted_devices RLS
-- ---------------------------------------------------------------------------
select policies_are('public', 'trusted_devices', array['trusted_devices_select_own', 'trusted_devices_delete_own'],
  'trusted_devices has exactly the expected policies');
select tests.login(:'pia');
select results_eq('select label from public.trusted_devices', array['Pia phone'],
  'trusted_devices_select_own: a player lists only their own devices');
select throws_ok('select token_hash from public.trusted_devices', '42501', null, 'token hashes are never readable');
select throws_ok($$ insert into public.trusted_devices (user_id, token_hash) values (auth.uid(), sha256('x')) $$,
  '42501', null, 'a player cannot create device trust directly');
select throws_ok($$ update public.trusted_devices set expires_at = now() + interval '10 years' $$,
  '42501', null, 'a player cannot extend device trust');
delete from public.trusted_devices where label = 'Max phone';
select tests.logout();
select results_eq($$ select count(*)::int from public.trusted_devices where label = 'Max phone' $$, array[1],
  'a player cannot remove another player''s device');
select tests.login(:'pia');
delete from public.trusted_devices where label = 'Pia phone';
select tests.logout();
select results_eq($$ select count(*)::int from public.trusted_devices where label = 'Pia phone' $$, array[0],
  'trusted_devices_delete_own: a player removes their own device trust');

select tests.login(:'max', false);
select is_empty('select id from public.trusted_devices', 'an unverified session sees no devices');
select throws_ok('select * from public.device_codes', '42501', null, 'players cannot read email codes');
select throws_ok('select * from public.rate_limits', '42501', null, 'players cannot read rate limits');
select throws_ok($$ select app.rate_limit('x', 1, interval '1 minute') $$, '42501', null,
  'players cannot call the rate limiter directly');
select tests.logout();

-- ---------------------------------------------------------------------------
-- app.rate_limit
-- ---------------------------------------------------------------------------
select results_eq(
  $$ select app.rate_limit('booking_create:u1', 3, interval '1 minute', '2026-12-05 19:00:10+01') from generate_series(1, 3) $$,
  $$ values (true), (true), (true) $$, 'rate_limit allows up to the maximum in a window');
select is(app.rate_limit('booking_create:u1', 3, interval '1 minute', '2026-12-05 19:00:40+01'), false,
  'rate_limit rejects the next hit in the same window');
select is(app.rate_limit('booking_create:u1', 3, interval '1 minute', '2026-12-05 19:00:50+01'), false,
  'and keeps rejecting');
select results_eq($$ select category, target from audit.entries where event = 'rate_limit.hit' $$,
  $$ values ('security'::text, 'booking_create:u1'::text) $$,
  'the first rejected hit of a window is written once to the audit log as a security event');
select is(app.rate_limit('booking_create:u1', 3, interval '1 minute', '2026-12-05 19:01:00+01'), true,
  'a new window starts over');
select is(app.rate_limit('booking_create:u2', 3, interval '1 minute', '2026-12-05 19:00:50+01'), true,
  'keys are counted separately');
select throws_ok($$ select app.rate_limit('k', 0, interval '1 minute') $$, '22023', 'invalid_rate_limit',
  'a zero maximum is rejected');

-- ---------------------------------------------------------------------------
-- app.purge_expired_security_rows
-- ---------------------------------------------------------------------------
insert into public.trusted_devices (user_id, token_hash, expires_at) values (:'pia', sha256('old'), now() - interval '1 day');
insert into public.rate_limits (key, window_start, hits) values ('old:key', now() - interval '2 days', 1);
select app.purge_expired_security_rows();
select results_eq($$ select count(*)::int from public.rate_limits where key = 'old:key' $$,
  array[0], 'purge_expired_security_rows removes old rate-limit windows');
select results_eq($$ select count(*)::int from public.trusted_devices where expires_at < now() $$,
  array[0], 'purge_expired_security_rows removes expired device trust');

select * from finish();
rollback;
