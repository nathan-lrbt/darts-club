-- New-device verification (tasks 4.2/4.3).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);

create schema tests;
create function tests.create_user(p_email text, p_lang text default 'fr')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('first_name','F','last_name','L','birthdate','2000-01-01','language',p_lang,
                             'terms_version','t','privacy_version','p'), now());
  return uid;
end $$;
create function tests.new_session(uid uuid) returns uuid language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id, aal) values (sid, uid, 'aal1');
  return sid;
end $$;
-- Stand-in for the Edge Function: the service role with no user JWT.
create function tests.as_service() returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
end $$;
create function tests.as_user(uid uuid, sid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated', 'aal', p_aal,
    'session_id', sid, 'app_role', 'player', 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
grant usage on schema tests to service_role, authenticated, anon;
grant execute on all functions in schema tests to service_role, authenticated, anon;

select tests.create_user('pia@example.test', 'en') as pia \gset
select tests.create_user('max@example.test') as max \gset
select tests.new_session(:'pia') as s1 \gset
select tests.new_session(:'pia') as s2 \gset
select tests.new_session(:'max') as smax \gset

-- ---------------------------------------------------------------------------
-- my_session_status
-- ---------------------------------------------------------------------------
select tests.as_user(:'pia', :'s1');
select is(public.my_session_status(), '{"verified": false, "active": true, "aal": "aal1"}'::jsonb,
  'my_session_status: a new session is not verified');
select is_empty('select 1 from public.profiles where id = auth.uid() and (select app.session_verified())',
  'an unverified session has no access to player data');
set local role postgres;
set local role anon;
select throws_ok($$ select public.my_session_status() $$, '42501', null, 'anonymous callers are refused');

-- ---------------------------------------------------------------------------
-- device_code_issue
-- ---------------------------------------------------------------------------
select tests.as_service();
select public.device_code_issue(:'pia', :'s1') as issued \gset
select ok((:'issued'::jsonb ->> 'code') ~ '^[0-9]{6}$', 'device_code_issue: returns a 6-digit code');
select is(:'issued'::jsonb - 'code', '{"ok": true, "status": "code_sent", "email": "pia@example.test", "language": "en"}'::jsonb,
  'with the address and language for the email');
set local role postgres;
select is((select code_hash from public.device_codes where session_id = :'s1'),
  app.device_code_hash(:'s1', :'issued'::jsonb ->> 'code'), 'only the code''s hash is stored');
select ok((select expires_at between now() + interval '9 minutes' and now() + interval '10 minutes'
           from public.device_codes where session_id = :'s1'), 'the code expires after 10 minutes');

select tests.as_service();
select is(public.device_code_issue(:'pia', :'smax') ->> 'error', 'invalid_session',
  'a session of another user is refused');
select is(public.device_code_issue(:'pia', gen_random_uuid()) ->> 'error', 'invalid_session', 'an unknown session is refused');

-- ---------------------------------------------------------------------------
-- device_code_verify
-- ---------------------------------------------------------------------------
select is(public.device_code_verify(:'pia', :'s2', '123456') ->> 'error', 'no_code', 'device_code_verify: no pending code');
select is(public.device_code_verify(:'max', :'s1', :'issued'::jsonb ->> 'code') ->> 'error', 'invalid_session',
  'another user cannot use the code');
select is(public.device_code_verify(:'pia', :'s1', 'abc') ->> 'error', 'invalid', 'a malformed code counts as a wrong attempt');
select is(public.device_code_verify(:'pia', :'s1',
  case when :'issued'::jsonb ->> 'code' = '000000' then '000001' else '000000' end),
  '{"ok": false, "error": "invalid", "attempts_left": 3}'::jsonb, 'a wrong code reports the attempts left');

select public.device_code_verify(:'pia', :'s1', :'issued'::jsonb ->> 'code', '  Pixel 9  ') as verified \gset
select ok((:'verified'::jsonb ->> 'ok')::boolean and length(:'verified'::jsonb ->> 'trust_token') = 64,
  'the right code verifies the session and returns a 256-bit trust token');
set local role postgres;
select is((select method from public.verified_sessions where session_id = :'s1'), 'email_code', 'the session is verified');
select is_empty(format('select 1 from public.device_codes where session_id = %L', :'s1'), 'the code is used up');
select results_eq(format($$ select label, token_hash from public.trusted_devices where user_id = %L $$, :'pia'),
  format($$ values ('Pixel 9'::text, extensions.digest(%L, 'sha256')) $$, :'verified'::jsonb ->> 'trust_token'),
  'the device is trusted, with only the token''s hash stored');
select ok((select expires_at > now() + interval '89 days' from public.trusted_devices where user_id = :'pia'),
  'device trust lasts 90 days');

select tests.as_user(:'pia', :'s1');
select is((public.my_session_status() ->> 'verified')::boolean, true, 'my_session_status: verified after the code');
select tests.as_service();
select is(public.device_code_issue(:'pia', :'s1') ->> 'status', 'verified', 'no new code for a verified session');

-- Lockout after 5 wrong attempts
select public.device_code_issue(:'max', :'smax') as max_code \gset
select is(public.device_code_verify(:'max', :'smax', 'x') ->> 'error', 'invalid', 'attempt 1')
  from generate_series(1, 1);
select public.device_code_verify(:'max', :'smax', 'x') from generate_series(2, 4);
select is(public.device_code_verify(:'max', :'smax', 'x') ->> 'error', 'too_many_attempts', 'the 5th wrong attempt locks the code');
select is(public.device_code_verify(:'max', :'smax', :'max_code'::jsonb ->> 'code') ->> 'error', 'too_many_attempts',
  'even the right code is refused once locked');
set local role postgres;
select ok(exists(select 1 from audit.entries where event = 'device_code.locked' and actor_id = :'max'),
  'the lockout is audited as a security event');
select tests.as_service();
select is(public.device_code_issue(:'max', :'smax') ->> 'status', 'code_sent', 'a new code can be requested');
set local role postgres;
select is((select attempts from public.device_codes where session_id = :'smax'), 0, 'which resets the attempts');

-- Expired code
update public.device_codes set expires_at = now() - interval '1 second' where session_id = :'smax';
select tests.as_service();
select is(public.device_code_verify(:'max', :'smax', '123456') ->> 'error', 'expired', 'an expired code is refused');
select is(public.device_code_verify(:'max', :'smax', '123456') ->> 'error', 'no_code', 'and removed');

-- Issue rate limit: 5 an hour (max already used 2)
select results_eq($$ select count(*)::int from generate_series(1, 5) g
                     where public.device_code_issue('$$ || :'max' || $$', '$$ || :'smax' || $$') ->> 'error' = 'rate_limited' $$,
  array[2], 'code emails are limited to 5 an hour per user');

-- ---------------------------------------------------------------------------
-- device_trust_check
-- ---------------------------------------------------------------------------
select is(public.device_trust_check(:'pia', :'s2', :'verified'::jsonb ->> 'trust_token'), true,
  'device_trust_check: a trusted device verifies a new session');
set local role postgres;
select is((select method from public.verified_sessions where session_id = :'s2'), 'trusted_device', 'recorded as trusted device');
select tests.new_session(:'max') as smax2 \gset
select tests.as_service();
select is(public.device_trust_check(:'max', :'smax2', :'verified'::jsonb ->> 'trust_token'), false,
  'another user''s trust token does not work');
select is(public.device_trust_check(:'pia', :'s2', null), false, 'no token, no trust');
set local role postgres;
update public.trusted_devices set expires_at = now() - interval '1 second' where user_id = :'pia';
select tests.new_session(:'pia') as s3 \gset
select tests.as_service();
select is(public.device_trust_check(:'pia', :'s3', :'verified'::jsonb ->> 'trust_token'), false, 'an expired trust is refused');

-- Suspended account
set local role postgres;
update public.profiles set status = 'suspended' where id = :'pia';
select tests.as_service();
select is(public.device_code_issue(:'pia', :'s3') ->> 'error', 'invalid_session', 'a suspended account gets no code');
set local role postgres;
update public.profiles set status = 'active' where id = :'pia';

-- device_email_proof (session opened with an email one-time code)
select tests.new_session(:'max') as smax3 \gset
select tests.as_service();
select public.device_email_proof(:'max', :'smax3', 'Phone') as proof \gset
select ok((:'proof'::jsonb ->> 'ok')::boolean and length(:'proof'::jsonb ->> 'trust_token') = 64,
  'device_email_proof: verifies the session and returns a trust token');
select is(public.device_email_proof(:'pia', :'smax3') ->> 'error', 'invalid_session', 'only for the session''s owner');
set local role postgres;
select is((select method from public.verified_sessions where session_id = :'smax3'), 'email_code',
  'recorded as an email proof');
select ok(exists(select 1 from public.trusted_devices where user_id = :'max'
                 and token_hash = extensions.digest(:'proof'::jsonb ->> 'trust_token', 'sha256')), 'and the device is trusted');

-- Privileges
select ok((select bool_and(app.random_six_digits() ~ '^[0-9]{6}$') from generate_series(1, 200)),
  'random_six_digits always gives 6 digits, zero-padded');
select ok(app.session_belongs_to(:'pia', :'s1') and not app.session_belongs_to(:'pia', :'smax'),
  'session_belongs_to matches the session to its owner');
select ok(not has_function_privilege('authenticated', 'public.device_email_proof(uuid, uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.device_code_verify(uuid, uuid, text, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.device_code_issue(uuid, uuid, boolean)', 'execute')
      and not has_function_privilege('authenticated', 'public.device_trust_check(uuid, uuid, text)', 'execute')
      and not has_function_privilege('anon', 'public.service_rate_limit(text, int, int)', 'execute'),
  'only the service role can issue or check codes and trust tokens');
select tests.as_service();
select is(public.service_rate_limit('ip:test', 1, 60) and not public.service_rate_limit('ip:test', 1, 60), true,
  'service_rate_limit counts hits for the Edge Function');

select * from finish();
rollback;
