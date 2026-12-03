-- Profiles, roles, auth hooks, access helpers and profile RLS (tasks 3.1–3.3).
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(59);

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;

create function tests.create_user(p_email text, p_role public.user_role default 'player',
                                  p_nickname text default null)
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('first_name', 'First', 'last_name', 'Last', 'birthdate', '2000-01-01',
                             'nickname', p_nickname, 'terms_version', 't1', 'privacy_version', 'p1'),
          now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;

-- Act as `uid` with the claims the access-token hook would issue.
create function tests.login(uid uuid, p_aal text default 'aal1', p_verified boolean default true)
returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text; s text;
begin
  set local role postgres;
  select role::text, status::text into r, s from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', uid, 'role', 'authenticated', 'aal', p_aal, 'session_id', sid,
    'app_role', r, 'app_status', s)::text, true);
  set local role authenticated;
end $$;

create function tests.logout() returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', '', true);
end $$;

create function tests.anon() returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
end $$;

grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

-- Fixtures
select tests.create_user('alice@example.test', 'player', 'Alice') as alice \gset
select tests.create_user('bob@example.test', 'player', 'Bob') as bob \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('ada@example.test', 'admin') as ada \gset

-- ---------------------------------------------------------------------------
-- 3.1 Schema and sign-up trigger (app.handle_new_user)
-- ---------------------------------------------------------------------------
select has_table('public', 'profiles', 'profiles table exists');
select columns_are('public', 'profiles', array[
  'id', 'first_name', 'last_name', 'nickname', 'avatar_path', 'birthdate', 'phone', 'language',
  'role', 'status', 'terms_version', 'privacy_version', 'terms_accepted_at', 'created_at', 'updated_at'],
  'profiles has the expected columns');
select has_trigger('auth', 'users', 'on_auth_user_created', 'sign-up trigger (handle_new_user) exists');
select results_eq(
  format($$ select first_name, role::text, status::text, language, terms_version from public.profiles where id = %L $$, :'alice'),
  $$ values ('First', 'player', 'active', 'fr', 't1') $$,
  'handle_new_user creates a player profile from the sign-up metadata');
select throws_ok(
  $$ update public.profiles set nickname = 'ALICE' where id <> (select id from public.profiles where nickname = 'Alice') and nickname = 'Bob' $$,
  '23505', null, 'nicknames are unique regardless of case');
select throws_ok(
  format($$ update public.profiles set language = 'de' where id = %L $$, :'alice'),
  '23514', null, 'language must be fr or en');

-- app.touch_updated_at
update public.profiles set updated_at = now() - interval '1 day' where id = :'bob';
update public.profiles set nickname = 'Bobby' where id = :'bob';
select ok((select updated_at > now() - interval '1 minute' from public.profiles where id = :'bob'),
  'touch_updated_at refreshes updated_at');

-- ---------------------------------------------------------------------------
-- 3.2 Hooks
-- ---------------------------------------------------------------------------
-- app.before_user_created
select is(app.before_user_created('{"user":{"user_metadata":{"first_name":"A","last_name":"B","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}}}'),
  '{}'::jsonb, 'before_user_created accepts a complete sign-up');
select is(app.before_user_created('{"user":{"user_metadata":{"first_name":"A","last_name":"B","birthdate":"2000-01-01"}}}') #>> '{error,message}',
  'terms_not_accepted', 'before_user_created refuses sign-up without accepted terms');
select is(app.before_user_created('{"user":{"user_metadata":{"last_name":"B","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}}}') #>> '{error,message}',
  'name_required', 'before_user_created requires names');
select is(app.before_user_created('{"user":{"user_metadata":{"first_name":"A","last_name":"B","birthdate":"not-a-date","terms_version":"t","privacy_version":"p"}}}') #>> '{error,message}',
  'birthdate_required', 'before_user_created rejects an invalid birthdate');
select is(app.before_user_created(jsonb_build_object('user', jsonb_build_object('user_metadata', jsonb_build_object(
  'first_name','A','last_name','B','birthdate', (current_date + 1)::text,'terms_version','t','privacy_version','p')))) #>> '{error,message}',
  'birthdate_required', 'before_user_created rejects a future birthdate');

-- app.custom_access_token_hook
select is(app.custom_access_token_hook(jsonb_build_object('user_id', :'sam', 'claims', '{"aal":"aal1"}'::jsonb)) -> 'claims',
  '{"aal":"aal1","app_role":"staff","app_status":"active"}'::jsonb,
  'custom_access_token_hook adds role and status claims');
update public.profiles set status = 'suspended' where id = :'bob';
select is(app.custom_access_token_hook(jsonb_build_object('user_id', :'bob', 'claims', '{}'::jsonb)) #>> '{error,message}',
  'account_suspended', 'custom_access_token_hook refuses a suspended account');
update public.profiles set status = 'active' where id = :'bob';
select is(app.custom_access_token_hook(jsonb_build_object('user_id', gen_random_uuid(), 'claims', '{}'::jsonb)) -> 'claims' ->> 'app_role',
  'player', 'custom_access_token_hook defaults to player');
select ok(not has_function_privilege('authenticated', 'app.custom_access_token_hook(jsonb)', 'execute'),
  'API users cannot call custom_access_token_hook');
select ok(not has_function_privilege('anon', 'app.before_user_created(jsonb)', 'execute'),
  'API users cannot call before_user_created');
select ok(has_function_privilege('supabase_auth_admin', 'app.custom_access_token_hook(jsonb)', 'execute'),
  'the auth server can call custom_access_token_hook');

-- ---------------------------------------------------------------------------
-- 3.2 Access helpers: app.is_staff, app.is_admin, app.session_verified, app.is_active
-- ---------------------------------------------------------------------------
select tests.login(:'sam', 'aal2');
select ok(app.is_staff(), 'is_staff: staff at aal2');
select ok(not app.is_admin(), 'is_admin: staff is not admin');
select tests.login(:'sam', 'aal1');
select ok(not app.is_staff(), 'is_staff: staff at aal1 refused');
select tests.login(:'ada', 'aal2');
select ok(app.is_staff() and app.is_admin(), 'is_admin: admin at aal2 (also staff)');
select tests.login(:'ada', 'aal1');
select ok(not app.is_admin(), 'is_admin: admin at aal1 refused');
select tests.login(:'alice', 'aal2');
select ok(not app.is_staff(), 'is_staff: player at aal2 refused');

select tests.login(:'alice', 'aal1', true);
select ok(app.session_verified() and app.is_active(), 'session_verified: email-code verified session');
select tests.login(:'alice', 'aal1', false);
select ok(not app.session_verified(), 'session_verified: unverified session refused');
select tests.login(:'alice', 'aal2', false);
select ok(app.session_verified(), 'session_verified: authenticator (aal2) session');
select tests.anon();
select ok(not app.session_verified() and not app.is_staff(), 'anonymous caller is neither verified nor staff');
-- A stale token of a suspended account: claims say suspended.
select tests.logout();
select set_config('request.jwt.claims', jsonb_build_object('sub', :'sam', 'aal', 'aal2', 'app_role', 'staff', 'app_status', 'suspended')::text, true);
select ok(not app.is_active() and not app.is_staff(), 'is_active: suspended claims refused');
select tests.logout();

-- ---------------------------------------------------------------------------
-- 3.2 Last admin protection (app.protect_last_admin)
-- ---------------------------------------------------------------------------
select throws_ok(format($$ update public.profiles set role = 'player' where id = %L $$, :'ada'),
  'P0001', 'last_admin', 'the last admin cannot be demoted');
select throws_ok(format($$ update public.profiles set status = 'suspended' where id = %L $$, :'ada'),
  'P0001', 'last_admin', 'the last admin cannot be suspended');
select throws_ok(format($$ delete from auth.users where id = %L $$, :'ada'),
  'P0001', 'last_admin', 'the last admin cannot be deleted');
update public.profiles set role = 'admin' where id = :'sam';
select lives_ok(format($$ update public.profiles set role = 'player' where id = %L $$, :'ada'),
  'an admin can be demoted when another admin remains');
update public.profiles set role = 'admin' where id = :'ada';
update public.profiles set role = 'staff' where id = :'sam';

-- ---------------------------------------------------------------------------
-- 3.3 Profile RLS
-- ---------------------------------------------------------------------------
select policies_are('public', 'profiles',
  array['profiles_select_own', 'profiles_select_staff', 'profiles_update_own', 'profiles_auth_admin_read'],
  'profiles has exactly the expected policies');

-- Player, verified session
select tests.login(:'alice', 'aal1', true);
select results_eq('select count(*)::int from public.profiles', array[1], 'profiles_select_own: a player sees only their own profile');
select is((select id from public.profiles), :'alice'::uuid, 'profiles_select_own: and it is theirs');
select is_empty(format('select * from public.profiles where id = %L', :'bob'), 'a player cannot read another player''s profile');
select lives_ok($$ update public.profiles set nickname = 'Ali', phone = '+41 79 000 00 00', language = 'en' where id = auth.uid() $$,
  'profiles_update_own: a player edits their own nickname, phone and language');
select is((select nickname from public.profiles where id = :'alice'), 'Ali', 'the edit is saved');
select throws_ok($$ update public.profiles set birthdate = '1990-01-01' where id = auth.uid() $$,
  '42501', null, 'a player cannot edit their birthdate');
select throws_ok($$ update public.profiles set role = 'admin' where id = auth.uid() $$,
  '42501', null, 'a player cannot change their role');
select throws_ok($$ update public.profiles set status = 'active' where id = auth.uid() $$,
  '42501', null, 'a player cannot change their status');
update public.profiles set nickname = 'Hacked' where id = :'bob';
select tests.logout();
select is((select nickname from public.profiles where id = :'bob'), 'Bobby', 'a player cannot edit another player''s profile');
select throws_ok($$ set local role authenticated; insert into public.profiles (id, first_name, last_name, birthdate, terms_version, privacy_version) values (gen_random_uuid(), 'x', 'y', '2000-01-01', 't', 'p') $$,
  '42501', null, 'a player cannot insert profiles');
select tests.logout();
select throws_ok($$ set local role authenticated; delete from public.profiles $$,
  '42501', null, 'a player cannot delete profiles');
select tests.logout();

-- Player, unverified session (new device not confirmed yet)
select tests.login(:'alice', 'aal1', false);
select is_empty('select * from public.profiles', 'an unverified session cannot read even its own profile');
update public.profiles set nickname = 'Unverified' where id = auth.uid();
select tests.logout();
select is((select nickname from public.profiles where id = :'alice'), 'Ali', 'an unverified session cannot edit its profile');

-- Staff
select tests.login(:'sam', 'aal2');
select results_eq('select count(*)::int from public.profiles', array[4], 'profiles_select_staff: staff at aal2 read all profiles');
update public.profiles set nickname = 'ByStaff' where id = :'alice';
select tests.logout();
select is((select nickname from public.profiles where id = :'alice'), 'Ali', 'staff cannot edit players'' profiles directly');
select tests.login(:'sam', 'aal1', false);
select is_empty(format('select * from public.profiles where id = %L', :'alice'), 'staff at aal1 cannot read players'' profiles');

-- Anonymous
select tests.anon();
select throws_ok('select * from public.profiles', '42501', null, 'anonymous callers cannot read profiles');
select throws_ok('select * from public.player_directory', '42501', null, 'anonymous callers cannot read the player directory');
select throws_ok('select * from public.verified_sessions', '42501', null, 'anonymous callers cannot read verified sessions');

-- Player directory: nicknames only
select tests.login(:'alice', 'aal1', true);
select is((select nickname from public.player_directory where id = :'bob'), 'Bobby', 'a verified player sees other players'' nicknames');
select columns_are('public', 'player_directory', array['id', 'nickname', 'avatar_path'],
  'the directory exposes no email, phone or birthdate');
select throws_ok('select * from public.verified_sessions', '42501', null, 'players cannot read verified sessions');
select tests.login(:'alice', 'aal1', false);
select is_empty('select * from public.player_directory', 'an unverified session sees no directory');

-- profiles_auth_admin_read: the auth server reads role and status
select tests.logout();
select policy_roles_are('public', 'profiles', 'profiles_auth_admin_read', array['supabase_auth_admin'],
  'profiles_auth_admin_read applies only to the auth server');
select ok(has_table_privilege('supabase_auth_admin', 'public.profiles', 'select'),
  'the auth server can read profiles for the access-token hook');

select * from finish();
rollback;
