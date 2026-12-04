-- Staff PINs and their lockout (task 4.8).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(49);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"1990-07-14","terms_version":"t","privacy_version":"p"}', now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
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
create function tests.fresh_auth() returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  select gen_random_uuid(), (current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid, now(), now(), m
  from unnest(array['password', 'totp']) m
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('pia@example.test') as pia \gset
insert into public.staff_devices (id, name, secret_hash)
values ('dddddddd-0000-0000-0000-000000000001', 'Bar tablet', 'hash-1'),
       ('dddddddd-0000-0000-0000-000000000002', 'Spare tablet', 'hash-2'),
       ('dddddddd-0000-0000-0000-000000000003', 'Old tablet', 'hash-3');
update public.staff_devices set revoked_at = now() where id = 'dddddddd-0000-0000-0000-000000000003';

-- ---------------------------------------------------------------------------
-- app.is_trivial_pin
-- ---------------------------------------------------------------------------
select ok(app.is_trivial_pin('000000') and app.is_trivial_pin('777777'), 'app.is_trivial_pin: one repeated digit');
select ok(app.is_trivial_pin('123456') and app.is_trivial_pin('654321') and app.is_trivial_pin('345678')
          and app.is_trivial_pin('012345'), 'runs up or down');
select ok(app.is_trivial_pin('121212') and app.is_trivial_pin('123123') and app.is_trivial_pin('474747'),
  'repeated pairs and triples');
select ok(app.is_trivial_pin('112233') and app.is_trivial_pin('147258'), 'common choices');
select ok(not app.is_trivial_pin('482915') and not app.is_trivial_pin('730146'), 'ordinary PINs are fine');

-- ---------------------------------------------------------------------------
-- set_my_pin
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select throws_ok($$ select public.set_my_pin('482915') $$, '42501', 'not_authorized',
  'set_my_pin: players have no PIN');
select tests.login(:'sam', 'aal1');
select throws_ok($$ select public.set_my_pin('482915') $$, '42501', 'not_authorized',
  'staff need their second factor');
select tests.login(:'sam');
select throws_ok($$ select public.set_my_pin('482915') $$, '42501', 'reauth_required',
  'staff need to re-authenticate first');
select tests.fresh_auth();
select is(public.set_my_pin('48291') ->> 'error', 'invalid_pin', 'a PIN has 6 digits');
select is(public.set_my_pin('48291a') ->> 'error', 'invalid_pin', '... digits only');
select is(public.set_my_pin('123456') ->> 'error', 'trivial_pin', 'a trivial PIN is refused');
select is(public.set_my_pin('140790') ->> 'error', 'trivial_pin', 'the birthdate (DDMMYY) is refused');
select is(public.set_my_pin('900714') ->> 'error', 'trivial_pin', '... and YYMMDD');
select is(public.my_pin_status() ->> 'has_pin', 'false', 'my_pin_status: no PIN yet');
select is(public.set_my_pin('482915') ->> 'ok', 'true', 'a valid PIN is set');
select is(public.my_pin_status() ->> 'has_pin', 'true', '... and shown as set');
select throws_ok($$ select pin_hash from public.staff_pins $$, '42501', null,
  'the hash cannot be read through the API, even by its owner');
set local role postgres;
select ok((select pin_hash like '$2a$12$%' and pin_hash <> '482915' from public.staff_pins where user_id = :'sam'),
  'only a bcrypt hash (cost 12) is stored');
select ok(exists (select 1 from audit.entries where event = 'pin.set' and actor_id = :'sam'
                  and category = 'security'), 'setting a PIN is a security event');
select tests.login(:'pia');
select is(public.my_pin_status(), null, 'players get no PIN status');

-- ---------------------------------------------------------------------------
-- app.verify_staff_pin
-- ---------------------------------------------------------------------------
set local role postgres;
select is(app.verify_staff_pin(:'sam', '482915', 'dddddddd-0000-0000-0000-000000000001'), 'ok',
  'app.verify_staff_pin: the right PIN');
select is(app.verify_staff_pin(:'ada', '482915', 'dddddddd-0000-0000-0000-000000000001'), 'no_pin',
  'a member without a PIN');
select is(app.verify_staff_pin(:'pia', '482915', 'dddddddd-0000-0000-0000-000000000001'), 'not_staff',
  'a player is not staff');
select is(app.verify_staff_pin(:'sam', '482915', 'dddddddd-0000-0000-0000-000000000003'), 'device_unavailable',
  'a revoked device');
select is(app.verify_staff_pin(:'sam', '482915', gen_random_uuid()), 'device_unavailable', 'an unknown device');

select is(app.verify_staff_pin(:'sam', '000001', 'dddddddd-0000-0000-0000-000000000001'), 'wrong', 'a wrong PIN');
select is((select failed_count from public.staff_pins where user_id = :'sam'), 1, '... is counted');
select is(app.verify_staff_pin(:'sam', '482915', 'dddddddd-0000-0000-0000-000000000001'), 'ok',
  'the right PIN still works');
select is((select failed_count from public.staff_pins where user_id = :'sam'), 0, '... and resets the count');
select ok(exists (select 1 from audit.entries where event = 'pin.failed' and actor_id = :'sam'
                  and device_id = 'dddddddd-0000-0000-0000-000000000001'), 'a failure is logged with the device');

select is(array_agg(app.verify_staff_pin(:'sam', 'x' || n, 'dddddddd-0000-0000-0000-000000000001') order by n),
  array['wrong', 'wrong', 'wrong', 'wrong', 'locked'], '5 wrong PINs lock the member')
from generate_series(1, 5) n;
select is(app.verify_staff_pin(:'sam', '482915', 'dddddddd-0000-0000-0000-000000000002'), 'locked',
  'while locked, even the right PIN is refused, on any device');
select ok((select locked_until between now() + interval '14 minutes' and now() + interval '16 minutes'
           from public.staff_pins where user_id = :'sam'), 'for 15 minutes');
select ok(exists (select 1 from audit.entries where event = 'pin.locked' and actor_id = :'sam'
                  and category = 'security'), 'the lockout is a security event (alerts: task 4.11)');
-- After the lock: the right PIN works again, and a wrong one starts a new count.
update public.staff_pins set locked_until = now() - interval '1 second' where user_id = :'sam';
select is(app.verify_staff_pin(:'sam', '999999', 'dddddddd-0000-0000-0000-000000000001'), 'wrong',
  'after the lock, a wrong PIN starts a new count');
select is((select failed_count from public.staff_pins where user_id = :'sam'), 1, '... at 1');
select is(app.verify_staff_pin(:'sam', '482915', 'dddddddd-0000-0000-0000-000000000001'), 'ok',
  'and the right PIN works again');

select tests.login(:'sam');
select tests.fresh_auth();
select is(public.my_pin_status() ->> 'locked_until', null, 'my_pin_status: not locked');
select is(public.set_my_pin('730146') ->> 'ok', 'true', 'a member can change their PIN');
set local role postgres;
select is(app.verify_staff_pin(:'sam', '482915', 'dddddddd-0000-0000-0000-000000000001'), 'wrong',
  'the old PIN no longer works');

-- 20 wrong PINs on one device within an hour suspend it (spread over members to avoid
-- their own lock: the device counts every failure).
update public.staff_pins set failed_count = 0, locked_until = null where user_id = :'sam';
insert into public.pin_attempts (staff_id, device_id, ok, at)
select :'sam', 'dddddddd-0000-0000-0000-000000000002', false, now() - interval '70 minutes'
from generate_series(1, 30);
insert into public.pin_attempts (staff_id, device_id, ok)
select :'sam', 'dddddddd-0000-0000-0000-000000000002', false from generate_series(1, 18);
select is(app.verify_staff_pin(:'sam', '111110', 'dddddddd-0000-0000-0000-000000000002'), 'wrong',
  'failures older than an hour do not count (19 in the hour)');
update public.staff_pins set failed_count = 0 where user_id = :'sam';
select is(app.verify_staff_pin(:'sam', '111110', 'dddddddd-0000-0000-0000-000000000002'), 'device_suspended',
  'the 20th failure in an hour suspends the device');
select isnt((select suspended_at from public.staff_devices where id = 'dddddddd-0000-0000-0000-000000000002'), null,
  '... which is recorded');
select is(app.verify_staff_pin(:'sam', '730146', 'dddddddd-0000-0000-0000-000000000002'), 'device_suspended',
  'a suspended device refuses even the right PIN');
select ok(exists (select 1 from audit.entries where event = 'staff_device.suspended'
                  and device_id = 'dddddddd-0000-0000-0000-000000000002'), 'the suspension is a security event');
select is(app.verify_staff_pin(:'sam', '730146', 'dddddddd-0000-0000-0000-000000000001'), 'ok',
  'other devices are not affected');

-- ---------------------------------------------------------------------------
-- No access from the API
-- ---------------------------------------------------------------------------
select tests.login(:'ada');
select throws_ok($$ select app.verify_staff_pin(gen_random_uuid(), '482915', gen_random_uuid()) $$, '42501', null,
  'browsers cannot call the PIN check, not even admins');
select throws_ok($$ select 1 from public.pin_attempts $$, '42501', null, 'nor read the attempts');
select throws_ok($$ select 1 from public.staff_devices $$, '42501', null, 'nor read devices directly');

select * from finish();
rollback;
