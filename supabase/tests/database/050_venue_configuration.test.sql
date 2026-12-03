-- Resources, opening hours, settings and their admin RPCs (task 5.1).
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(59);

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
create function tests.logout() returns void language plpgsql as $$
begin set local role postgres; perform set_config('request.jwt.claims', '', true); end $$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test') as pia \gset

-- ---------------------------------------------------------------------------
-- Value validation: app.setting_value_valid, app.is_chf
-- ---------------------------------------------------------------------------
select ok(app.setting_value_valid('integer', '30', 5, 240), 'integer within bounds');
select ok(not app.setting_value_valid('integer', '-1', 1, 365), 'negative integer below bounds');
select ok(not app.setting_value_valid('integer', '1.5', 0, 10), 'non-integral integer');
select ok(not app.setting_value_valid('integer', '"30"', 0, 100), 'string is not an integer');
select ok(app.setting_value_valid('integer_list', '[60, 90, 120]', 15, 480), 'integer list');
select ok(not app.setting_value_valid('integer_list', '[]', 15, 480), 'empty list');
select ok(not app.setting_value_valid('integer_list', '[60, 60]', 15, 480), 'duplicate list values');
select ok(not app.setting_value_valid('integer_list', '[60, 5]', 15, 480), 'list value out of bounds');
select ok(app.is_chf('40.50', 0, 1000) and app.setting_value_valid('chf', '40', 0, 1000), 'is_chf: CHF amounts');
select ok(not app.is_chf('40.505', 0, 1000), 'is_chf: at most 2 decimals');
select ok(app.setting_value_valid('chf_rate', '{"chf": 1, "minutes": 5}', 0, 1000), 'price rate');
select ok(not app.setting_value_valid('chf_rate', '{"chf": 1, "minutes": 0}', 0, 1000), 'rate with 0 minutes');
select ok(not app.setting_value_valid('chf_rate', '{"chf": 1, "minutes": 5, "x": 1}', 0, 1000), 'rate with extra key');
select ok(app.setting_value_valid('chf_by_minutes', '{"60": 35, "90": 45}', 0, 1000), 'price by duration');
select ok(not app.setting_value_valid('chf_by_minutes', '{"sixty": 35}', 0, 1000), 'duration key must be minutes');
select ok(not app.setting_value_valid('chf_by_minutes', '{}', 0, 1000), 'empty price table');
select ok(not app.setting_value_valid('unknown', '1', 0, 1), 'unknown kind');
select ok(not app.setting_value_valid('integer', null, 0, 1), 'null value');

-- ---------------------------------------------------------------------------
-- Settings table and defaults
-- ---------------------------------------------------------------------------
select results_eq('select count(*)::int from public.settings', array[22], 'every default parameter is seeded');
select is(app.setting_int('accounts.min_age'), 16, 'setting_int reads the minimum account age');
select is(app.setting('booking.durations_minutes'), '[60, 90, 120]'::jsonb, 'setting reads a list value');
select throws_ok($$ insert into public.settings (key, kind, value, min_value, max_value) values ('x.y', 'integer', '-5', 0, 10) $$,
  '23514', null, 'an invalid value is rejected by the CHECK constraint');

-- ---------------------------------------------------------------------------
-- admin_update_setting
-- ---------------------------------------------------------------------------
select tests.login(:'ada', 'aal2');
select is(public.admin_update_setting('booking.free_cancel_minutes', '240'), '240'::jsonb,
  'admin_update_setting: an admin changes the cancellation cutoff');
select throws_ok($$ select public.admin_update_setting('booking.horizon_days', '-3') $$,
  '22023', 'invalid_setting_value', 'a negative booking horizon is rejected');
select throws_ok($$ select public.admin_update_setting('nope.nope', '1') $$,
  '22023', 'unknown_setting', 'an unknown setting is rejected');
select throws_ok($$ update public.settings set value = '1' where key = 'booking.horizon_days' $$,
  '42501', null, 'even an admin cannot update the table directly (RPC only)');
select tests.logout();
select is(app.setting_int('booking.horizon_days'), 30, 'the rejected value left the setting unchanged');
select results_eq(
  $$ select before ->> 'value', after ->> 'value', category from audit.entries
     where event = 'settings.update' and target = 'settings:booking.free_cancel_minutes' $$,
  $$ values ('120', '240', 'business') $$,
  'audit_config_change records the old and new values');
select is((select actor_id from audit.entries where event = 'settings.update' limit 1), :'ada'::uuid,
  'the audit entry names the admin');

select tests.login(:'sam', 'aal2');
select throws_ok($$ select public.admin_update_setting('booking.free_cancel_minutes', '10') $$,
  '42501', 'not_authorized', 'require_admin: staff cannot change a parameter');
select tests.login(:'pia');
select throws_ok($$ select public.admin_update_setting('booking.free_cancel_minutes', '10') $$,
  '42501', 'not_authorized', 'players cannot change a parameter');
select tests.login(:'ada', 'aal1');
select throws_ok($$ select public.admin_update_setting('booking.free_cancel_minutes', '10') $$,
  '42501', 'not_authorized', 'an admin without the second factor cannot change a parameter');
select tests.logout();
set local role anon;
select throws_ok($$ select public.admin_update_setting('booking.free_cancel_minutes', '10') $$,
  '42501', null, 'anonymous callers cannot change a parameter');
set local role postgres;
select is(app.setting_int('booking.free_cancel_minutes'), 240, 'refused calls left the value unchanged');

-- ---------------------------------------------------------------------------
-- Reading settings (RLS)
-- ---------------------------------------------------------------------------
select policies_are('public', 'settings', array['settings_select_public', 'settings_select_staff'],
  'settings has exactly the expected policies');
select tests.login(:'pia');
select ok((select bool_and(is_public) from public.settings), 'settings_select_public: players read only public settings');
select is_empty($$ select 1 from public.settings where key = 'loyalty.self_declared_per_day' $$,
  'players never see internal thresholds');
select ok(not has_function_privilege('authenticated', 'app.setting(text)', 'execute'),
  'players cannot call the server-side setting reader');
select tests.login(:'sam', 'aal2');
select results_eq('select count(*)::int from public.settings', array[22], 'settings_select_staff: staff read all settings');
select tests.login(:'pia', 'aal1', false);
select is_empty('select 1 from public.settings', 'an unverified session reads no settings');
select tests.logout();

-- ---------------------------------------------------------------------------
-- Resources (admin_upsert_resource, RLS)
-- ---------------------------------------------------------------------------
select tests.login(:'ada', 'aal2');
select public.admin_upsert_resource(null, 'Lane 1', 'electronic_lane', 2, 8) as lane \gset
select public.admin_upsert_resource(null, 'Old lane', 'traditional_lane', 2, 8, false) as old_lane \gset
select lives_ok(format($$ select public.admin_upsert_resource(%L, 'Lane 1', 'electronic_lane', 2, 6) $$, :'lane'),
  'admin_upsert_resource: an admin edits a lane''s capacity');
select throws_ok($$ select public.admin_upsert_resource(null, 'Bad', 'table', 5, 2) $$,
  '23514', null, 'minimum capacity above maximum is rejected');
select throws_ok($$ select public.admin_upsert_resource(gen_random_uuid(), 'X', 'table', 1, 2) $$,
  '22023', 'unknown_resource', 'editing an unknown resource is rejected');
select tests.logout();
select ok((select code ~ '^[a-z0-9]{8,24}$' from public.resources where id = :'lane'), 'each resource gets a random code');
select results_eq($$ select count(*)::int from audit.entries where target = 'resources:' || $$ || quote_literal(:'lane') || $$ $$,
  array[2], 'resource creation and edit are audited');

select tests.login(:'pia');
select throws_ok(format($$ select public.admin_upsert_resource(%L, 'Lane 1', 'electronic_lane', 2, 40) $$, :'lane'),
  '42501', 'not_authorized', 'a player cannot change a lane''s capacity');
select throws_ok(format($$ update public.resources set max_capacity = 40 where id = %L $$, :'lane'),
  '42501', null, 'nor update the table directly');
select ok(exists(select 1 from public.resources where id = :'lane') and not exists(select 1 from public.resources where id = :'old_lane'),
  'resources_select_active: players see active resources only');
select tests.login(:'sam', 'aal2');
select ok(exists(select 1 from public.resources where id = :'old_lane'), 'resources_select_staff: staff also see inactive resources');
select tests.logout();
set local role anon;
select throws_ok('select * from public.resources', '42501', null, 'anonymous callers cannot read resources');
set local role postgres;

-- ---------------------------------------------------------------------------
-- Opening hours and exceptions
-- ---------------------------------------------------------------------------
select tests.login(:'ada', 'aal2');
select public.admin_set_opening_hours(5::smallint, '[{"opens":"17:00","closes":"02:00"}]');
select public.admin_set_opening_hours(5::smallint, '[{"opens":"16:00","closes":"18:00"},{"opens":"19:00","closes":"02:00"}]');
select public.admin_set_opening_exception('2026-12-25', true, '[]', '{"fr":"Noël"}');
select public.admin_set_opening_exception('2026-12-31', false, '[{"opens":"18:00","closes":"04:00"}]');
select throws_ok($$ select public.admin_set_opening_exception('2027-01-01', false, '[]') $$,
  '22023', 'invalid_ranges', 'a non-closed exception needs ranges');
select throws_ok($$ select public.admin_set_opening_hours(1::smallint, '{"opens":"17:00"}') $$,
  '22023', 'invalid_ranges', 'opening hours must be a list of ranges');
select public.admin_clear_opening_exception('2026-12-31');
select tests.logout();

select results_eq($$ select opens::text, closes::text from public.opening_hours where weekday = 5 order by opens $$,
  $$ values ('16:00:00', '18:00:00'), ('19:00:00', '02:00:00') $$,
  'admin_set_opening_hours replaces a weekday''s ranges, including past-midnight closing');
select results_eq($$ select day::text, closed from public.opening_exceptions $$,
  $$ values ('2026-12-25', true) $$,
  'admin_set_opening_exception marks a closed day; admin_clear_opening_exception removes one');
select ok((select count(*) >= 5 from audit.entries where target like 'opening_%'), 'opening-hour changes are audited');

select policies_are('public', 'opening_hours', array['opening_hours_select'], 'opening_hours policies');
select policies_are('public', 'opening_exceptions', array['opening_exceptions_select'], 'opening_exceptions policies');
select tests.login(:'pia');
select throws_ok($$ select public.admin_set_opening_exception('2026-12-24', true) $$,
  '42501', 'not_authorized', 'a player cannot close a day');
select tests.login(:'pia', 'aal1', false);
select is_empty('select 1 from public.opening_hours', 'an unverified session reads no opening hours');

select * from finish();
rollback;
