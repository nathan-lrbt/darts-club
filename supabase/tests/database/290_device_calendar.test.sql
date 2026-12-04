-- The staff calendar on a staff tablet, each change confirmed with the PIN (task 4.10).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(37);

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
-- Signs the next device call as the back-office server does (optionally with another key
-- or an old timestamp), then acts as the public key.
create function tests.sign(p_fn text, p_cred text, p_staff uuid default null, p_age int default 0,
                           p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ts text := (extract(epoch from now())::bigint - p_age)::text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.headers', jsonb_build_object('x-dartclub-device', 'v1.' || ts || '.' || encode(
    extensions.hmac(concat_ws('|', 'v1', p_fn, app.sha256_hex(p_cred), coalesce(p_staff::text, ''), ts),
                    coalesce(p_key, app.vault_secret('staff_device_hmac_key')), 'sha256'), 'hex'))::text, true);
end $$;
grant usage on schema tests to authenticated, anon;

select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test') as pia \gset
update public.profiles set nickname = 'Pia17', phone = '+41 79 000 00 00' where id = :'pia';
insert into public.staff_pins (user_id, pin_hash) values (:'sam', extensions.crypt('482915', extensions.gen_salt('bf', 4)));
\set secret 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
insert into public.staff_devices (name, secret_hash, paired_at) values ('Bar tablet', app.sha256_hex(:'secret'), now())
returning id as device \gset
insert into public.resources (name, type, min_capacity, max_capacity, display_order)
values ('T-Lane 1', 'traditional_lane', 1, 8, 901) returning id as lane1 \gset
insert into public.resources (name, type, min_capacity, max_capacity, display_order)
values ('T-Lane 2', 'traditional_lane', 1, 8, 902) returning id as lane2 \gset
\set day_start '2031-03-04 10:00+01'

-- Calls a device function as the back-office server would, signed for p_staff.
create function tests.cal(p_staff uuid, p_from timestamptz, p_days int)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform tests.sign('device_calendar', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', p_staff);
  set local role anon;
  r := public.device_calendar('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', p_staff, p_from, p_days);
  set local role postgres;
  return r;
end $$;
create function tests.act(p_staff uuid, p_pin text, p_action text, p_args jsonb)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform tests.sign('device_calendar_action', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', p_staff);
  set local role anon;
  r := public.device_calendar_action('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', p_staff, p_pin,
                                     p_action, p_args);
  set local role postgres;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Booking, with the PIN
-- ---------------------------------------------------------------------------
select is(tests.act(:'sam', '000001', 'book', jsonb_build_object('resource', :'lane1', 'starts_at', :'day_start',
  'minutes', 90, 'party', 4, 'guest_name', 'Caller')) ->> 'error', 'pin_wrong', 'a wrong PIN refuses a booking');
select is_empty(format('select 1 from public.bookings where resource_id = %L', :'lane1'), '... nothing is booked');

select ok((tests.act(:'sam', '482915', 'book', jsonb_build_object('resource', :'lane1', 'starts_at', :'day_start',
  'minutes', 90, 'party', 4, 'guest_name', 'Caller', 'guest_phone', '+41 22 000 00 00')) ->> 'ok')::boolean,
  'a guest booking with the PIN');
select is((select created_by from public.bookings where resource_id = :'lane1'), :'sam'::uuid, '... made by the member');
select ok(exists (select 1 from audit.entries where event = 'booking.staff_create' and actor_id = :'sam'
                  and device_id = :'device'), '... on the tablet');
select ok((tests.act(:'sam', '482915', 'book', jsonb_build_object('resource', :'lane2', 'starts_at', :'day_start',
  'minutes', 60, 'party', 2, 'member', 'pia17')) ->> 'ok')::boolean, 'a member found by nickname (case ignored)');
select is((select player_id from public.bookings where resource_id = :'lane2'), :'pia'::uuid, '... is the player');
select is(tests.act(:'sam', '482915', 'book', jsonb_build_object('resource', :'lane2', 'starts_at', :'day_start',
  'minutes', 60, 'party', 2, 'member', 'nobody')) ->> 'error', 'member_not_found', 'an unknown member');
select is(tests.act(:'sam', '482915', 'book', jsonb_build_object('resource', :'lane1', 'starts_at', :'day_start',
  'minutes', 60, 'party', 2, 'guest_name', 'Other')) ->> 'error', 'unavailable', 'an overlapping booking');
select is(tests.act(:'sam', '482915', 'book', jsonb_build_object('resource', 'nope', 'starts_at', :'day_start')) ->> 'error',
  'invalid', 'malformed arguments');
select is(tests.act(:'sam', '482915', 'dance', '{}') ->> 'error', 'invalid', 'an unknown action');

-- ---------------------------------------------------------------------------
-- The calendar view
-- ---------------------------------------------------------------------------
select tests.cal(:'sam', '2031-03-04 06:00+01', 1) as cal \gset
select is(:'cal'::jsonb ->> 'ok', 'true', 'device_calendar: the unlocked member sees the day');
select ok((:'cal'::jsonb -> 'resources') @> jsonb_build_array(jsonb_build_object('id', :'lane1', 'name', 'T-Lane 1')),
  '... its resources');
select is((select count(*)::int from jsonb_array_elements(:'cal'::jsonb -> 'bookings') b
           where b ->> 'resource_id' in (:'lane1', :'lane2')), 2, '... its bookings');
select is((select b -> 'profiles' ->> 'nickname' from jsonb_array_elements(:'cal'::jsonb -> 'bookings') b
           where b ->> 'resource_id' = :'lane2'), 'Pia17', '... with the member''s name');
select is(tests.cal(:'sam', '2031-03-04 06:00+01', 8) ->> 'error', 'invalid', 'at most a week');
select tests.sign('device_calendar', :'secret', null);
set local role anon;
select is(public.device_calendar(:'secret', null, '2031-03-04 06:00+01', 1) ->> 'error', 'not_staff',
  'the calendar needs a member');
select tests.sign('device_calendar', :'secret', :'pia');
set local role anon;
select throws_ok(format('select public.device_calendar(%L, %L, %L, 1)', :'secret', :'sam', '2031-03-04 06:00+01'),
  '42501', 'device_unauthorized', 'a forged staff id is rejected');
set local role postgres;

-- ---------------------------------------------------------------------------
-- Status, blocks
-- ---------------------------------------------------------------------------
select id as guest_booking from public.bookings where resource_id = :'lane1' \gset
select is(tests.act(:'sam', '482915', 'status', jsonb_build_object('booking', :'guest_booking', 'status', 'arrived')) ->> 'ok',
  'true', 'status: marked arrived');
select ok(exists (select 1 from audit.entries where event = 'booking.status' and actor_id = :'sam'
                  and device_id = :'device' and target = :'guest_booking'), '... by the member on the tablet');
select is(tests.act(:'sam', '482915', 'status', jsonb_build_object('booking', :'guest_booking', 'status', 'party')) ->> 'error',
  'invalid', 'an unknown status');

select is(tests.act(:'sam', '482915', 'block', jsonb_build_object('resources', jsonb_build_array(:'lane2'),
  'from', '2031-03-04 09:00+01', 'to', '2031-03-04 23:00+01', 'reason', 'tournament')) ->> 'error', 'overlaps',
  'block: overlapping bookings are listed first');
select ok((tests.act(:'sam', '482915', 'block', jsonb_build_object('resources', jsonb_build_array(:'lane2'),
  'from', '2031-03-04 09:00+01', 'to', '2031-03-04 23:00+01', 'reason', 'tournament', 'cancel', true)) ->> 'ok')::boolean,
  '... then blocked, cancelling them');
select is((select status::text from public.bookings where resource_id = :'lane2'), 'cancelled', '... cancelled by the club');
select id as block from public.resource_blocks where resource_id = :'lane2' \gset
select is((select created_by from public.resource_blocks where id = :'block'), :'sam'::uuid, '... by the member');
select ok(exists (select 1 from audit.entries where event = 'resource_blocks.insert' and actor_id = :'sam'
                  and device_id = :'device'), '... audited with the member and the tablet');
select is(tests.act(:'sam', '482915', 'unblock', jsonb_build_object('block', :'block')) ->> 'ok', 'true', 'unblock');
select ok(exists (select 1 from audit.entries where event = 'resource_blocks.delete' and actor_id = :'sam'
                  and device_id = :'device'), '... audited too');

-- ---------------------------------------------------------------------------
-- The staff path is unchanged, and signed-in staff are never taken for the tablet
-- ---------------------------------------------------------------------------
select tests.login(:'sam');
select is(public.staff_block_resources(array[:'lane1'::uuid], '2031-03-05 10:00+01', '2031-03-05 12:00+01',
  'maintenance') ->> 'ok', 'true', 'staff_block_resources still works for staff');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'resource_blocks.insert' and actor_id = :'sam'
                  and device_id is null and after ->> 'reason' = 'maintenance'), '... audited without a device');

set local role anon;
select throws_ok($$ select app.calendar_block(null, null, null, null, null, null, null) $$, '42501', null,
  'the internals are not callable');
select throws_ok($$ select app.find_member('x') $$, '42501', null, '... nor app.find_member');
set local role postgres;
select is(app.find_member(''), '{"error": "invalid"}'::jsonb, 'find_member refuses an empty query');
select is(app.calendar_set_status(:'sam', null, gen_random_uuid(), 'arrived') ->> 'error', 'not_found',
  'app.calendar_set_status: an unknown booking');
select is(app.calendar_book(:'sam', null, :'lane1', now(), 10, 2, null, 'x', null, null) ->> 'error', 'invalid',
  'app.calendar_book: too short');
-- app.act_as names the acting member and device for the transaction; a session wins.
select set_config('request.jwt.claims', '', true);
select app.act_as(:'sam', :'device');
select is(array[app.acting_user(), app.acting_device()], array[:'sam'::uuid, :'device'::uuid],
  'app.act_as: app.acting_user() and app.acting_device() name the tablet''s member');
select tests.login(:'pia');
set local role postgres;
select is(array[app.acting_user(), app.acting_device()], array[:'pia'::uuid, null],
  '... but a signed-in user is always themselves, without a device');

select * from finish();
rollback;
