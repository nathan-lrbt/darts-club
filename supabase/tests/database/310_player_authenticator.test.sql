-- Optional authenticator for players (task 4.3): once verified, it replaces the email code.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

create schema tests;
create function tests.create_user(p_email text)
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
  return uid;
end $$;
-- Opens a session and makes it current; returns its id.
create function tests.login(uid uuid, p_aal text)
returns uuid language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  set local role postgres;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', 'player', 'app_status', 'active')::text, true);
  set local role authenticated;
  return sid;
end $$;
-- Records how the session passed its second step (as verify-device does).
create function tests.second_step(p_session uuid, p_method text)
returns void language sql security definer set search_path = '' as $$
  insert into public.verified_sessions (session_id, user_id, method, verified_at)
  select p_session, user_id, p_method, now() from auth.sessions where id = p_session
$$;
create function tests.amr(p_session uuid, p_method text)
returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  values (gen_random_uuid(), p_session, now(), now(), p_method)
$$;
create function tests.factor(p_user uuid, p_status text)
returns uuid language sql security definer set search_path = '' as $$
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), p_user, 'Phone ' || p_status, 'totp', p_status::auth.factor_status, now(), now())
  returning id
$$;
create function tests.verified() returns boolean language sql as $$
  select (public.my_session_status() ->> 'verified')::boolean
$$;
create function tests.fresh() returns boolean language sql as $$
  select public.my_reauth_status() ->> 'fresh_until' is not null
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.create_user('pia@example.test') as pia \gset
select tests.create_user('tom@example.test') as tom \gset

-- ---------------------------------------------------------------------------
-- Without an authenticator: the email code and trusted devices verify a session
-- ---------------------------------------------------------------------------
select tests.login(:'pia', 'aal1') as s_email \gset
select tests.second_step(:'s_email', 'email_code');
select ok(tests.verified(), 'a player without an authenticator is verified by the email code');
select tests.login(:'pia', 'aal1') as s_device \gset
select tests.second_step(:'s_device', 'trusted_device');
select ok(tests.verified(), '... or by a trusted device');

-- An enrollment in progress changes nothing
set local role postgres;
select tests.factor(:'pia', 'unverified') as f_draft \gset
select tests.login(:'pia', 'aal1') as s_device2 \gset
select tests.second_step(:'s_device2', 'trusted_device');
select ok(tests.verified(), 'an unfinished enrollment does not lock the player out');
set local role postgres;
select is(app.has_verified_factor(:'pia'), false, 'has_verified_factor: an unverified factor does not count');

-- ---------------------------------------------------------------------------
-- With a verified authenticator: only aal2 counts
-- ---------------------------------------------------------------------------
update auth.mfa_factors set status = 'verified' where id = :'f_draft';
select is(app.has_verified_factor(:'pia'), true, 'has_verified_factor: a verified factor counts');
select tests.login(:'pia', 'aal1') as s_device3 \gset
select tests.second_step(:'s_device3', 'trusted_device');
select ok(not tests.verified(), 'a trusted device no longer replaces the authenticator');
select tests.login(:'pia', 'aal1') as s_email2 \gset
select tests.second_step(:'s_email2', 'email_code');
select ok(not tests.verified(), 'an email code no longer replaces the authenticator');
select throws_ok('select public.my_wallet()', '42501', 'not_authorized',
  'such a session cannot read player data');
select tests.login(:'pia', 'aal2') as s_totp \gset
select ok(tests.verified(), 'the authenticator (aal2) verifies the session');

-- Re-authentication: the email code does not count as the second factor any more
select tests.login(:'pia', 'aal1') as s_reauth_email \gset
select tests.amr(:'s_reauth_email', 'password');
select tests.second_step(:'s_reauth_email', 'email_code');
select ok(not tests.fresh(), 're-authentication with an email code is refused when an authenticator exists');
select tests.login(:'pia', 'aal2') as s_reauth_totp \gset
select tests.amr(:'s_reauth_totp', 'password');
select tests.amr(:'s_reauth_totp', 'totp');
select ok(tests.fresh(), 're-authentication with password and authenticator is fresh');

-- Another account is unaffected
select tests.login(:'tom', 'aal1') as s_tom \gset
select tests.amr(:'s_tom', 'password');
select tests.second_step(:'s_tom', 'email_code');
select ok(tests.verified() and tests.fresh(), 'an account without an authenticator keeps the email code');

-- Removing the authenticator brings the email code back
set local role postgres;
delete from auth.mfa_factors where user_id = :'pia';
select tests.login(:'pia', 'aal1') as s_after \gset
select tests.second_step(:'s_after', 'email_code');
select ok(tests.verified(), 'after removing the authenticator, the email code verifies again');

select ok(not has_function_privilege('authenticated', 'app.has_verified_factor(uuid)', 'execute')
      and not has_function_privilege('anon', 'app.has_verified_factor(uuid)', 'execute'),
  'has_verified_factor is internal');

select * from finish();
rollback;
