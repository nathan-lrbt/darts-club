-- Validation of opening ranges entered from the admin pages (task 5.4).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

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
create function tests.login(uid uuid, p_aal text default 'aal2')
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
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- app.opening_ranges_error
-- ---------------------------------------------------------------------------
select is(app.opening_ranges_error('[]'), null, 'opening_ranges_error: an empty list is valid (closed)');
select is(app.opening_ranges_error('[{"opens":"17:00","closes":"02:00"}]'), null, 'a range past midnight is valid');
select is(app.opening_ranges_error('[{"opens":"12:00","closes":"14:00:00"},{"opens":"17:00","closes":"00:00"}]'), null,
  'two separate ranges are valid, with or without seconds');
select is(app.opening_ranges_error('[{"opens":"17:00","closes":"23:00"},{"opens":"22:00","closes":"02:00"}]'),
  'overlapping_ranges', 'overlapping ranges are refused');
select is(app.opening_ranges_error('[{"opens":"20:00","closes":"02:00"},{"opens":"21:00","closes":"22:00"}]'),
  'overlapping_ranges', 'a range inside one past midnight is refused');
select is(app.opening_ranges_error('[{"opens":"12:00","closes":"14:00"},{"opens":"14:00","closes":"16:00"}]'), null,
  'ranges that touch are valid');
select is(app.opening_ranges_error('[{"opens":"17:00","closes":"17:00"}]'), 'invalid_ranges', 'a range must not be empty');
select is(app.opening_ranges_error('[{"opens":"25:00","closes":"02:00"}]'), 'invalid_ranges', 'times must be valid');
select is(app.opening_ranges_error('[{"opens":"17:00"}]'), 'invalid_ranges', 'both times are required');
select is(app.opening_ranges_error('["17:00"]'), 'invalid_ranges', 'each range is an object');
select is(app.opening_ranges_error('{"opens":"17:00","closes":"18:00"}'), 'invalid_ranges', 'ranges come as a list');
select is(app.opening_ranges_error(
  '[{"opens":"08:00","closes":"09:00"},{"opens":"10:00","closes":"11:00"},{"opens":"12:00","closes":"13:00"},
    {"opens":"14:00","closes":"15:00"},{"opens":"16:00","closes":"17:00"}]'), 'too_many_ranges', 'at most 4 ranges');

-- ---------------------------------------------------------------------------
-- The admin RPCs use it
-- ---------------------------------------------------------------------------
select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.login(:'ada');
select throws_ok($$ select public.admin_set_opening_hours(5::smallint,
  '[{"opens":"17:00","closes":"23:00"},{"opens":"22:00","closes":"02:00"}]') $$,
  '22023', 'overlapping_ranges', 'admin_set_opening_hours refuses overlapping ranges');
select throws_ok($$ select public.admin_set_opening_hours(8::smallint, '[]') $$,
  '22023', 'invalid_weekday', 'the weekday is 1 (Monday) to 7');
select public.admin_set_opening_hours(1::smallint, '[]');
select is_empty('select 1 from public.opening_hours where weekday = 1', 'an empty list closes the weekday');
select throws_ok($$ select public.admin_set_opening_exception('2026-12-31', false,
  '[{"opens":"18:00","closes":"18:00"}]') $$, '22023', 'invalid_ranges',
  'admin_set_opening_exception refuses an invalid range');
select throws_ok($$ select public.admin_set_opening_exception('2026-12-25', true, '[]', '{"en":"Christmas"}') $$,
  '22023', 'invalid_note', 'a note needs a French text');

select * from finish();
rollback;
