-- Authenticator brute-force protection (task 4.5).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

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
create function tests.login(uid uuid, p_aal text default 'aal1')
returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.factor(p_user uuid) returns uuid language sql as $$
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), p_user, 'phone ' || gen_random_uuid(), 'totp', 'verified', now(), now())
  returning id
$$;
create function tests.challenges(p_factor uuid, p_count int, p_verified boolean default false) returns void language sql as $$
  insert into auth.mfa_challenges (id, factor_id, created_at, verified_at, ip_address)
  select gen_random_uuid(), p_factor, now(), case when p_verified then now() end, '192.0.2.1'
  from generate_series(1, p_count)
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.create_user('sam@example.test', 'staff') as sam \gset

-- ---------------------------------------------------------------------------
-- Back-office lockout: 5 wrong codes in 15 minutes
-- ---------------------------------------------------------------------------
select tests.login(:'sam');
select is(public.mfa_lock_status() ->> 'locked_until', null, 'mfa_lock_status: not locked at first');
select is(public.mfa_record_failure() ->> 'locked_until', null, 'mfa_record_failure: one wrong code does not lock');
select public.mfa_record_failure(), public.mfa_record_failure(), public.mfa_record_failure();
select isnt(public.mfa_record_failure() ->> 'locked_until', null, 'the 5th wrong code locks');
select ok((public.mfa_lock_status() ->> 'locked_until')::timestamptz between now() + interval '14 minutes' and now() + interval '16 minutes',
  'for 15 minutes');
set local role postgres;
select is((select count(*)::int from audit.entries where event = 'mfa.locked' and target = :'sam'), 1, 'the lock is audited once');
update public.mfa_failures set failed_at = failed_at - interval '16 minutes' where user_id = :'sam';
select tests.login(:'sam');
select is(public.mfa_lock_status() ->> 'locked_until', null, 'app.mfa_locked_until: the lock ends after 15 minutes');

select throws_ok('select public.mfa_record_success()', '42501', 'not_authorized',
  'mfa_record_success: only after the second factor (aal2)');
select tests.login(:'sam', 'aal2');
select lives_ok('select public.mfa_record_success()', 'a successful second factor clears the failures');
set local role postgres;
select is((select count(*)::int from public.mfa_failures where user_id = :'sam'), 0, 'failures are forgotten');
insert into public.mfa_failures (user_id, failed_at) values (:'sam', now() - interval '2 days'), (:'sam', now());
select app.purge_expired_mfa_failures();
select is((select count(*)::int from public.mfa_failures where user_id = :'sam'), 1,
  'purge_expired_mfa_failures: rows older than a day are removed');

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select throws_ok('select public.mfa_record_failure()', '42501', 'not_authorized', 'a caller without a user is refused');
set local role postgres;
select ok(not has_function_privilege('anon', 'public.mfa_record_failure()', 'execute')
      and not has_function_privilege('authenticated', 'app.mfa_challenge_watch()', 'execute'),
  'anonymous callers have no access');

-- ---------------------------------------------------------------------------
-- Direct attempts against Supabase Auth: unverified challenges per hour
-- ---------------------------------------------------------------------------
select tests.create_user('pia@example.test') as pia \gset
select tests.factor(:'pia') as pia_factor \gset
insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'pia', 'aal1');
select tests.challenges(:'pia_factor', 3, true);
select tests.challenges(:'pia_factor', 5);
select is((select status::text from public.profiles where id = :'pia'), 'active',
  'mfa_challenge_watch: verified challenges and up to 5 open ones are normal');
select tests.challenges(:'pia_factor', 1);
select is((select status::text from public.profiles where id = :'pia'), 'suspended',
  'the 6th unverified challenge within an hour suspends the account');
select is((select count(*)::int from auth.sessions where user_id = :'pia'), 0, 'and revokes its sessions');
select ok(exists (select 1 from audit.entries where event = 'mfa.challenge_flood' and target = :'pia'
                  and (after ->> 'suspended')::boolean), 'and writes a security audit entry');

-- The last active admin keeps the account
select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.factor(:'ada') as ada_factor \gset
insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'ada', 'aal2');
select tests.challenges(:'ada_factor', 6);
select ok((select status::text from public.profiles where id = :'ada') = 'active'
      and (select count(*) from auth.sessions where user_id = :'ada') = 0,
  'the last active admin is not suspended, but loses every session');
select ok(exists (select 1 from audit.entries where event = 'mfa.challenge_flood' and target = :'ada'
                  and not (after ->> 'suspended')::boolean), 'and the flood is audited');

select * from finish();
rollback;
