-- Re-authentication for sensitive actions (task 4.6).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);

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
-- Records a sign-in method on a session, p_ago in the past.
create function tests.amr(p_session uuid, p_method text, p_ago interval default '0')
returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  values (gen_random_uuid(), p_session, now() - p_ago, now() - p_ago, p_method)
  on conflict (session_id, authentication_method) do update set updated_at = excluded.updated_at
$$;
create function tests.email_code(p_session uuid, p_ago interval default '0')
returns void language sql security definer set search_path = '' as $$
  insert into public.verified_sessions (session_id, user_id, method, verified_at)
  select p_session, user_id, 'email_code', now() - p_ago from auth.sessions where id = p_session
  on conflict (session_id) do update set method = 'email_code', verified_at = excluded.verified_at
$$;
create function tests.fresh() returns text language sql as $$
  select public.my_reauth_status() ->> 'fresh_until'
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('alf@example.test', 'admin') as alf \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test') as pia \gset

-- ---------------------------------------------------------------------------
-- Freshness: password and second factor, same session, within 5 minutes
-- ---------------------------------------------------------------------------
select tests.login(:'pia', 'aal1') as s_pia \gset
select is(tests.fresh(), null, 'my_reauth_status: a session with no recorded sign-in is not fresh');
select tests.amr(:'s_pia', 'password');
select is(tests.fresh(), null, 'reauth_fresh_until: the password alone is not enough');
select tests.email_code(:'s_pia', '1 minute');
select ok(tests.fresh()::timestamptz between now() + interval '3 minutes 59 seconds' and now() + interval '4 minutes 1 second',
  'recent_auth_at: password plus a fresh email code are fresh, for 5 minutes from the older one');
select tests.email_code(:'s_pia', '6 minutes');
select is(tests.fresh(), null, 'an email code older than 5 minutes is stale');
select tests.amr(:'s_pia', 'totp', '30 seconds');
select isnt(tests.fresh(), null, 'password plus a fresh authenticator code are fresh');
select tests.amr(:'s_pia', 'password', '10 minutes');
select is(tests.fresh(), null, 'a password entered 10 minutes ago is stale');

select tests.login(:'pia', 'aal1') as s_pia2 \gset
select tests.amr(:'s_pia', 'password');
select is(tests.fresh(), null, 'another session’s sign-in does not count');
select throws_ok('select app.require_recent_auth()', '42501', 'permission denied for function require_recent_auth',
  'app helpers are not callable by clients');
set local role postgres;
select throws_ok(format($$ select set_config('request.jwt.claims', '{"sub":"%s","session_id":"%s"}', true);
                          select app.require_recent_auth() $$, :'sam', :'s_pia'), '42501', 'reauth_required',
  'require_recent_auth: a session of another user is refused');
select is((select app.recent_auth_at(gen_random_uuid())), null, 'an unknown session has no sign-in time');

-- ---------------------------------------------------------------------------
-- end_my_other_session
-- ---------------------------------------------------------------------------
select tests.login(:'sam') as s_sam \gset
select tests.login(:'pia') as s_pia3 \gset
select public.end_my_other_session(:'s_pia');
select public.end_my_other_session(:'s_pia3');
select public.end_my_other_session(:'s_sam');
set local role postgres;
select ok(not exists (select 1 from auth.sessions where id = :'s_pia')
      and exists (select 1 from auth.sessions where id = :'s_pia3')
      and exists (select 1 from auth.sessions where id = :'s_sam'),
  'end_my_other_session: ends my other session, never the current one or someone else’s');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
set local role authenticated;
select throws_ok(format('select public.end_my_other_session(%L)', :'s_sam'), '42501', 'not_authorized',
  'a caller without a user is refused');
set local role postgres;

-- ---------------------------------------------------------------------------
-- Re-authentication by email code
-- ---------------------------------------------------------------------------
select tests.email_code(:'s_pia3', '2 hours');
select is(public.device_code_issue(:'pia', :'s_pia3') ->> 'status', 'verified',
  'device_code_issue: no code for a verified session by default');
select public.device_code_issue(:'pia', :'s_pia3', true) as reauth_code \gset
select is(:'reauth_code'::jsonb ->> 'status', 'code_sent', 'a re-authentication code is sent even when verified');
select ok((public.device_code_verify(:'pia', :'s_pia3', :'reauth_code'::jsonb ->> 'code') ->> 'ok')::boolean,
  'device_code_verify: the code is accepted');
select ok((select verified_at > now() - interval '5 seconds' and method = 'email_code'
           from public.verified_sessions where session_id = :'s_pia3'),
  'and refreshes the session’s email-code time');

-- ---------------------------------------------------------------------------
-- Gated admin actions
-- ---------------------------------------------------------------------------
select tests.login(:'ada') as s_ada \gset
select throws_ok($$ select public.admin_register_display_device('Bar') $$, '42501', 'reauth_required',
  'admin_register_display_device: a stale admin session is refused');
select throws_ok(format('select public.admin_revoke_display_device(%L)', gen_random_uuid()), '42501', 'reauth_required',
  'admin_revoke_display_device: a stale admin session is refused');
select throws_ok(format($$ select public.admin_set_role(%L, 'staff', 'promotion') $$, :'pia'), '42501', 'reauth_required',
  'admin_set_role: a stale admin session is refused');
select throws_ok(format($$ select public.admin_set_status(%L, 'suspended', 'abuse') $$, :'pia'), '42501', 'reauth_required',
  'admin_set_status: a stale admin session is refused');
select tests.amr(:'s_ada', 'password');
select tests.amr(:'s_ada', 'totp');

select public.admin_register_display_device('Bar') as reg \gset
select lives_ok(format('select public.admin_revoke_display_device(%L)', :'reg'::jsonb ->> 'id'),
  'a fresh admin registers and revokes a display device');
select throws_ok(format($$ select public.admin_set_role(%L, 'staff', ' ') $$, :'pia'), '22023', 'reason_required',
  'a role change needs a reason');
select throws_ok(format($$ select public.admin_set_role(%L, 'staff', 'x') $$, gen_random_uuid()), '22023', 'user_not_found',
  'an unknown user is refused');
select lives_ok(format($$ select public.admin_set_role(%L, 'player', 'no change') $$, :'pia'), 'the same role is a no-op');
select lives_ok(format($$ select public.admin_set_role(%L, 'staff', 'hired') $$, :'pia'), 'a fresh admin changes a role');
set local role postgres;
select is((select role::text from public.profiles where id = :'pia'), 'staff', 'the role is changed');
select is((select count(*)::int from auth.sessions where user_id = :'pia'), 0, 'and the member’s sessions end');
select is((select count(*)::int from audit.entries where event in ('profile.role', 'display_device.register', 'display_device.revoke')), 3,
  'role and device changes are audited');
select tests.login(:'ada') as s_ada_unused \gset
set local role postgres;
select set_config('request.jwt.claims', jsonb_build_object('sub', :'ada', 'role', 'authenticated', 'aal', 'aal2',
  'session_id', :'s_ada', 'app_role', 'admin', 'app_status', 'active')::text, true);
set local role authenticated;

select throws_ok(format($$ select public.admin_set_status(%L, 'suspended', '') $$, :'pia'), '22023', 'reason_required',
  'a status change needs a reason');
select throws_ok(format($$ select public.admin_set_status(%L, 'suspended', 'x') $$, gen_random_uuid()), '22023', 'user_not_found',
  'an unknown user is refused');
set local role postgres;
insert into auth.sessions (id, user_id, aal) values (gen_random_uuid(), :'sam', 'aal2');
insert into public.mfa_failures (user_id) values (:'sam');
set local role authenticated;
select public.admin_set_status(:'sam', 'suspended', 'challenge flood');
select lives_ok(format($$ select public.admin_set_status(%L, 'suspended', 'again') $$, :'sam'), 'the same status is a no-op');
set local role postgres;
select ok((select status::text from public.profiles where id = :'sam') = 'suspended'
      and not exists (select 1 from auth.sessions where user_id = :'sam'),
  'suspending ends the member’s sessions');
set local role authenticated;
select public.admin_set_status(:'sam', 'active', 'cleared');
set local role postgres;
select ok((select status::text from public.profiles where id = :'sam') = 'active'
      and not exists (select 1 from public.mfa_failures where user_id = :'sam'),
  'reactivating clears the authenticator lockout');
select throws_ok(format($$ select set_config('request.jwt.claims', '{"sub":"%s","role":"authenticated","aal":"aal2","session_id":"%s","app_role":"staff","app_status":"active"}', true);
                          set local role authenticated; select public.admin_set_role(%L, 'admin', 'x') $$, :'sam', :'s_sam', :'sam'),
  '42501', 'not_authorized', 'staff cannot change roles');
set local role postgres;

-- ---------------------------------------------------------------------------
-- Audit of authenticator changes through Supabase Auth
-- ---------------------------------------------------------------------------
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values ('11111111-1111-1111-1111-111111111111', :'alf', 'Backup', 'totp', 'unverified', now(), now()),
       ('22222222-2222-2222-2222-222222222222', :'alf', 'Draft', 'totp', 'unverified', now(), now());
update auth.mfa_factors set status = 'verified' where id = '11111111-1111-1111-1111-111111111111';
select ok((select (after ->> 'recent_reauth')::boolean = false and after ->> 'friendly_name' = 'Backup'
           from audit.entries where event = 'mfa.factor_added' and target = :'alf'),
  'mfa_factor_audit: a verified new factor is audited, with whether the account re-authenticated');
delete from auth.mfa_factors where id = '22222222-2222-2222-2222-222222222222';
select is((select count(*)::int from audit.entries where event = 'mfa.factor_removed'), 0,
  'removing an unfinished factor is not audited');
insert into auth.sessions (id, user_id, aal) values ('33333333-3333-3333-3333-333333333333', :'alf', 'aal2');
select tests.amr('33333333-3333-3333-3333-333333333333', 'password');
select tests.amr('33333333-3333-3333-3333-333333333333', 'totp');
delete from auth.mfa_factors where id = '11111111-1111-1111-1111-111111111111';
select ok((select (after ->> 'recent_reauth')::boolean from audit.entries
           where event = 'mfa.factor_removed' and target = :'alf'),
  'removing a verified factor is audited, here after a re-authentication');
update auth.mfa_factors set friendly_name = 'x' where user_id = :'alf';
select is((select count(*)::int from audit.entries where event like 'mfa.factor_%'), 2, 'other changes are not audited');

select ok(not has_function_privilege('anon', 'public.my_reauth_status()', 'execute')
      and not has_function_privilege('anon', 'public.admin_set_role(uuid, public.user_role, text)', 'execute')
      and not has_function_privilege('authenticated', 'app.mfa_factor_audit()', 'execute'),
  'anonymous callers have no access');

select * from finish();
rollback;
