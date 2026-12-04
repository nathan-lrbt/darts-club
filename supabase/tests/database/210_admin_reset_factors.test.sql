-- Admin reset of another account's authenticator apps (task 4.7).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(29);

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
-- Opens a session and makes it current; returns its id.
create function tests.login(uid uuid, p_aal text default 'aal2')
returns uuid language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
  return sid;
end $$;
-- Password and authenticator code just now, in the current session.
create function tests.fresh_auth() returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  select gen_random_uuid(), (current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid, now(), now(), m
  from unnest(array['password', 'totp']) m
$$;
create function tests.factor(uid uuid, p_name text, p_status text default 'verified')
returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), uid, p_name, 'totp', p_status::auth.factor_status, now(), now())
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('alf@example.test', 'admin') as alf \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test') as pia \gset

-- Sam has two apps, a draft, two sessions and failed codes on record.
select tests.factor(:'sam', 'Phone');
select tests.factor(:'sam', 'Backup');
select tests.factor(:'sam', 'Draft', 'unverified');
select tests.factor(:'alf', 'Phone');
insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'sam', 'aal2'), (gen_random_uuid(), :'sam', 'aal1');
insert into public.mfa_failures (user_id) values (:'sam'), (:'sam');
select is((select count(*)::int from audit.entries where event like 'mfa.%' and target in (:'sam', :'alf')), 0,
  'no factor event yet');

-- ---------------------------------------------------------------------------
-- Refused callers
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select throws_ok(format($$ select public.admin_reset_factors(%L, 'lost phone') $$, :'sam'), '42501', 'not_authorized',
  'admin_reset_factors: players cannot reset factors');
select tests.login(:'sam');
select tests.fresh_auth();
select throws_ok(format($$ select public.admin_reset_factors(%L, 'lost phone') $$, :'alf'), '42501', 'not_authorized',
  'staff cannot reset factors');
select tests.login(:'ada', 'aal1');
select tests.fresh_auth();
select throws_ok(format($$ select public.admin_reset_factors(%L, 'lost phone') $$, :'sam'), '42501', 'not_authorized',
  'an admin without the second factor cannot reset factors');
select tests.login(:'ada');
select throws_ok(format($$ select public.admin_reset_factors(%L, 'lost phone') $$, :'sam'), '42501', 'reauth_required',
  'an admin must have re-authenticated within 5 minutes');

-- ---------------------------------------------------------------------------
-- Checks on the request
-- ---------------------------------------------------------------------------
select tests.fresh_auth();
select throws_ok(format($$ select public.admin_reset_factors(%L, '  ') $$, :'sam'), '22023', 'reason_required',
  'a reason is required');
select throws_ok(format($$ select public.admin_reset_factors(%L, 'test') $$, :'ada'), '22023', 'cannot_reset_self',
  'an admin cannot reset their own factors');
select throws_ok($$ select public.admin_reset_factors(gen_random_uuid(), 'test') $$, '22023', 'user_not_found',
  'an unknown account is refused');
set local role postgres;
select is((select count(*)::int from auth.mfa_factors where user_id = :'sam'), 3, 'refused requests remove nothing');

-- ---------------------------------------------------------------------------
-- Reset
-- ---------------------------------------------------------------------------
select tests.login(:'ada');
select tests.fresh_auth();
select is(public.admin_reset_factors(:'sam', ' lost phone ') ->> 'factors_removed', '3',
  'admin_reset_factors: every factor is removed, draft included');
set local role postgres;
select is_empty(format('select 1 from auth.mfa_factors where user_id = %L', :'sam'), 'the member has no factor left');
select is_empty(format('select 1 from auth.sessions where user_id = %L', :'sam'), 'the member is signed out everywhere');
select is_empty(format('select 1 from public.mfa_failures where user_id = %L', :'sam'), 'failed codes are cleared');
select is((select count(*)::int from auth.mfa_factors where user_id = :'alf'), 1, 'other accounts keep their factors');
select is((select status::text from public.profiles where id = :'sam'), 'active', 'the account stays active');

select results_eq(
  format($$ select concat_ws('|', actor_id, target, after ->> 'factors_removed', after ->> 'reason', category)
            from audit.entries where event = 'mfa.factors_reset' and target = %L $$, :'sam'),
  array[concat_ws('|', :'ada', :'sam', '3', 'lost phone', 'security')],
  'the reset is audited with the admin, the member, the count and the reason');
select results_eq(
  format($$ select concat_ws('|', actor_id, after ->> 'admin_reset', after ->> 'recent_reauth')
            from audit.entries where event = 'mfa.factor_removed' and target = %L
            order by after ->> 'friendly_name' $$, :'sam'),
  array[concat_ws('|', :'ada', 'true', 'true'), concat_ws('|', :'ada', 'true', 'true')],
  'each removed app is audited under the admin who reset it (drafts are not)');

-- After the reset, a factor the member removes is theirs again.
select tests.factor(:'sam', 'New phone');
delete from auth.mfa_factors where user_id = :'sam';
select is((select actor_id from audit.entries where event = 'mfa.factor_removed' and target = :'sam' and after ->> 'admin_reset' = 'false'),
  :'sam'::uuid, 'outside a reset, the owner is named');

-- A member with no factor: the reset still signs them out.
insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'pia', 'aal1');
select tests.login(:'ada');
select tests.fresh_auth();
select is(public.admin_reset_factors(:'pia', 'support') ->> 'factors_removed', '0', 'an account with no factor: nothing removed');
set local role postgres;
select is_empty(format('select 1 from auth.sessions where user_id = %L', :'pia'), '... and still signed out everywhere');

-- ---------------------------------------------------------------------------
-- Break-glass: the database owner, from the dashboard's SQL editor
-- ---------------------------------------------------------------------------
select tests.factor(:'alf', 'Backup');
insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'alf', 'aal2');
update public.profiles set status = 'suspended' where id = :'alf';
select ok(not has_function_privilege(r, 'app.break_glass_reset_factors(text, text)', 'execute'),
  format('break_glass_reset_factors: %s cannot call it', r))
from unnest(array['anon', 'authenticated', 'service_role']) r;
select throws_ok($$ select app.break_glass_reset_factors('ALF@example.test', ' ') $$, '22023', 'note_required',
  'a note is required');
select throws_ok($$ select app.break_glass_reset_factors('nobody@example.test', 'n') $$, '22023', 'user_not_found',
  'an unknown email is refused');
select throws_ok($$ select app.break_glass_reset_factors('sam@example.test', 'n') $$, '22023', 'not_an_admin',
  'only an admin account can be recovered this way');
select is(app.break_glass_reset_factors(' ALF@example.test ', 'lost both phones, identity checked by phone'),
  '{"factors_removed": 2, "reactivated": true}'::jsonb,
  'the admin''s factors are removed and the lockout suspension lifted (email case ignored)');
select ok(not exists(select 1 from auth.mfa_factors where user_id = :'alf')
          and not exists(select 1 from auth.sessions where user_id = :'alf')
          and (select status::text from public.profiles where id = :'alf') = 'active',
  'no factor, no session, active again');
select is((select concat_ws('|', actor_id, after ->> 'note', after ->> 'db_user')
           from audit.entries where event = 'mfa.break_glass' and target = :'alf'),
  'lost both phones, identity checked by phone|postgres',
  'the break-glass reset is audited with its note and the database user');

select * from finish();
rollback;
