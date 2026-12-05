-- Bookings and resource blocks (task 10.1), booking arrival at check-in (6.1).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(77);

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
create function tests.anon() returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
end $$;
-- A local time on the test day (Geneva).
create function tests.at(p_time text, p_days int default 3) returns timestamptz language sql stable as $$
  select (((now() at time zone 'Europe/Zurich')::date + p_days) + p_time::time) at time zone 'Europe/Zurich'
$$;
create function tests.day(p_days int default 3) returns date language sql stable as $$
  select (now() at time zone 'Europe/Zurich')::date + p_days
$$;
-- Fresh rate-limit counters (10 booking calls a minute): each section starts clean.
create function tests.reset_limits() returns void language sql security definer set search_path = '' as $$
  delete from public.rate_limits
$$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test') as pia \gset
select tests.create_user('max@example.test') as max \gset
select tests.create_user('lou@example.test') as lou \gset

-- A known venue: 3 traditional lanes (2–8 people), the test day open 10:00–23:00,
-- today open all day (for check-in), default booking settings.
delete from public.bookings;
delete from public.resource_blocks;
update public.resources set active = false where type <> 'traditional_lane';
update public.resources set active = true, min_capacity = 2, max_capacity = 8 where type = 'traditional_lane';
select array_agg(id order by display_order, name) as lanes from public.resources where type = 'traditional_lane' \gset
delete from public.opening_exceptions;
insert into public.opening_exceptions (day, closed, opens, closes)
values (tests.day(), false, '10:00', '23:00'),
       (tests.day(0), false, '00:00', '23:59:59.999999'),
       (tests.day(-1), true, null, null);
update public.settings set value = '30' where key = 'booking.slot_minutes';
update public.settings set value = '[60, 90, 120]' where key = 'booking.durations_minutes';
update public.settings set value = '60' where key = 'booking.min_notice_minutes';
update public.settings set value = '30' where key = 'booking.horizon_days';
update public.settings set value = '3' where key = 'booking.max_active_per_player';
update public.settings set value = '120' where key = 'booking.free_cancel_minutes';
update public.settings set value = '15' where key = 'booking.no_show_grace_minutes';

-- ---------------------------------------------------------------------------
-- available_slots
-- ---------------------------------------------------------------------------
select tests.anon();
select throws_ok(format($$ select * from public.available_slots('traditional_lane', %L, 4, 90) $$, tests.day()),
  '42501', null, 'available_slots: anonymous callers are refused');
select tests.login(:'pia', 'aal1', false);
select throws_ok(format($$ select * from public.available_slots('traditional_lane', %L, 4, 90) $$, tests.day()),
  '42501', 'not_authorized', 'an unverified session is refused');

select tests.login(:'pia');
select is((select count(*)::int from public.available_slots('traditional_lane', tests.day(), 4, 90)), 24,
  'every 30 min from 10:00 to 21:30 fits 90 min before 23:00');
select is((select min(starts_at) from public.available_slots('traditional_lane', tests.day(), 4, 90)), tests.at('10:00'),
  'the first start is at opening');
select is((select max(starts_at) from public.available_slots('traditional_lane', tests.day(), 4, 90)), tests.at('21:30'),
  'the last start ends at closing');
select is((select resource_ids from public.available_slots('traditional_lane', tests.day(), 4, 90) limit 1),
  :'lanes'::uuid[], 'each start lists the free lanes by display order');
select is_empty(format($$ select * from public.available_slots('traditional_lane', %L, 4, 45) $$, tests.day()),
  'a duration that is not offered has no slots');
select is_empty(format($$ select * from public.available_slots('traditional_lane', %L, 10, 90) $$, tests.day()),
  'a party larger than every lane has no slots');
select is_empty(format($$ select * from public.available_slots('traditional_lane', %L, 4, 90) $$, tests.day(40)),
  'no slot beyond the booking horizon');
select is_empty(format($$ select * from public.available_slots('traditional_lane', %L, 4, 90) $$, tests.day(-1)),
  'no slot on a closed day');

-- ---------------------------------------------------------------------------
-- book_resource
-- ---------------------------------------------------------------------------
select public.book_resource('traditional_lane', tests.at('19:00'), 90, 4) as b1 \gset
select ok((:'b1'::jsonb ->> 'ok')::boolean and (:'b1'::jsonb ->> 'resource_id')::uuid = (:'lanes'::uuid[])[1],
  'book_resource: without a choice, the first free lane is assigned');
select is(public.book_resource('traditional_lane', tests.at('19:00'), 90, 4, (:'lanes'::uuid[])[3], 'Birthday')
            ->> 'resource_id', ((:'lanes'::uuid[])[3])::text,
  'a player can pick a specific lane');
select is(public.book_resource('traditional_lane', tests.at('19:30'), 60, 2, (:'lanes'::uuid[])[1]) ->> 'error',
  'unavailable', 'a lane already booked at that time is refused');
select ok(jsonb_array_length(public.book_resource('traditional_lane', tests.at('19:30'), 60, 2, (:'lanes'::uuid[])[1])
          -> 'alternatives') between 1 and 3, '... with up to 3 other start times');
select is(public.book_resource('traditional_lane', tests.at('19:00'), 90, 10) ->> 'max_party', '8',
  'a party too large is refused with the maximum');
select is(public.book_resource('traditional_lane', tests.at('19:15'), 90, 4) ->> 'error', 'not_bookable',
  'a start off the slot grid is refused');
select is(public.book_resource('traditional_lane', now() + interval '10 minutes', 60, 4) ->> 'error', 'not_bookable',
  'a start within the minimum notice is refused');
select is(public.book_resource('traditional_lane', tests.at('19:00', 40), 60, 4) ->> 'error', 'not_bookable',
  'a start beyond the horizon is refused');
select is(public.book_resource('traditional_lane', tests.at('19:00'), 45, 4) ->> 'error', 'invalid',
  'a duration that is not offered is refused');

select tests.reset_limits();
select public.book_resource('traditional_lane', tests.at('12:00'), 60, 2) ->> 'ok' as third \gset
select is(public.book_resource('traditional_lane', tests.at('14:00'), 60, 2) ->> 'error', 'limit_reached',
  'a 4th upcoming booking is refused (limit 3)');

select tests.login(:'max');
select is(public.book_resource('traditional_lane', tests.at('19:00'), 60, 2) ->> 'resource_id', ((:'lanes'::uuid[])[2])::text,
  'another player gets the last free lane at 19:00');
select is(public.book_resource('traditional_lane', tests.at('19:00'), 60, 2) ->> 'error', 'unavailable',
  'when every lane is taken, the slot is refused');
select ok(not exists (select 1 from public.available_slots('traditional_lane', tests.day(), 2, 60) where starts_at = tests.at('19:00')),
  'a full start time is no longer offered');

set local role postgres;
select throws_ok(format($$ insert into public.bookings (resource_id, player_id, period, party_size)
                           values (%L, %L, tstzrange(%L, %L), 2) $$,
                        (:'lanes'::uuid[])[1], :'lou', tests.at('19:30'), tests.at('20:00')),
  '23P01', null, 'the database itself refuses two overlapping bookings on a lane');
select lives_ok(format($$ insert into public.bookings (resource_id, player_id, period, party_size, status, cancelled_by)
                          values (%L, %L, tstzrange(%L, %L), 2, 'cancelled', 'player') $$,
                       (:'lanes'::uuid[])[1], :'lou', tests.at('19:30'), tests.at('20:00')),
  'a cancelled booking does not hold the lane');

-- ---------------------------------------------------------------------------
-- my_bookings and row access
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select is((select count(*)::int from public.bookings), 3, 'bookings_select_own: a player sees only their bookings');
select is((select jsonb_agg(e ->> 'starts_at') from jsonb_array_elements(public.my_bookings()) e),
  jsonb_build_array(tests.at('12:00'), tests.at('19:00'), tests.at('19:00')),
  'my_bookings: upcoming bookings, soonest first');
select is_empty('select 1 from public.resource_blocks', 'players do not see blocks');
select tests.login(:'sam', 'aal2');
select is((select count(*)::int from public.bookings), 5, 'bookings_select_staff: staff see every booking');

-- ---------------------------------------------------------------------------
-- modify_booking
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select tests.reset_limits();
select is(public.modify_booking((:'b1'::jsonb ->> 'booking_id')::uuid, tests.at('16:00'), 120, 6) ->> 'ok', 'true',
  'modify_booking: a booking moves to a free slot');
select is((select concat_ws('|', lower(period), upper(period), party_size, resource_id)
           from public.bookings where id = (:'b1'::jsonb ->> 'booking_id')::uuid),
  concat_ws('|', tests.at('16:00'), tests.at('18:00'), 6, (:'lanes'::uuid[])[1]),
  '... keeping its lane when it is free');
-- 19:00 is full again (lanes 2 and 3, plus a booking by Lou on lane 1).
set local role postgres;
insert into public.bookings (resource_id, player_id, period, party_size)
values ((:'lanes'::uuid[])[1], :'lou', tstzrange(tests.at('19:00'), tests.at('20:00')), 2);
select tests.login(:'pia');
select is(public.modify_booking((:'b1'::jsonb ->> 'booking_id')::uuid, tests.at('19:00'), 60, 2) ->> 'error', 'unavailable',
  'a move to a full slot is refused');
select is((select lower(period) from public.bookings where id = (:'b1'::jsonb ->> 'booking_id')::uuid), tests.at('16:00'),
  '... and the booking is unchanged');
select tests.login(:'max');
select is(public.modify_booking((:'b1'::jsonb ->> 'booking_id')::uuid, tests.at('11:00'), 60, 2) ->> 'error', 'not_found',
  'a player cannot move someone else''s booking');

-- Bookings starting soon (inserted directly: too close to book).
set local role postgres;
insert into public.bookings (id, resource_id, player_id, period, party_size)
values ('aaaaaaaa-0000-0000-0000-000000000001', (:'lanes'::uuid[])[1], :'max',
        tstzrange(now() + interval '1 hour', now() + interval '2 hours'), 2),
       ('aaaaaaaa-0000-0000-0000-000000000002', (:'lanes'::uuid[])[2], :'max',
        tstzrange(now() + interval '5 hours', now() + interval '6 hours'), 2),
       ('aaaaaaaa-0000-0000-0000-000000000003', (:'lanes'::uuid[])[3], :'lou',
        tstzrange(now() - interval '20 minutes', now() + interval '40 minutes'), 2),
       ('aaaaaaaa-0000-0000-0000-000000000004', (:'lanes'::uuid[])[2], :'lou',
        tstzrange(now() + interval '20 minutes', now() + interval '80 minutes'), 2);
select tests.login(:'max');
select is(public.modify_booking('aaaaaaaa-0000-0000-0000-000000000001', tests.at('11:00'), 60, 2) ->> 'error', 'too_late',
  'a booking cannot be moved after the free-cancellation cutoff');

-- ---------------------------------------------------------------------------
-- cancel_booking
-- ---------------------------------------------------------------------------
select is(public.cancel_booking('aaaaaaaa-0000-0000-0000-000000000002') ->> 'late', 'false',
  'cancel_booking: 5 hours before, the cancellation is free');
select is(public.cancel_booking('aaaaaaaa-0000-0000-0000-000000000001') ->> 'late', 'true',
  '1 hour before (cutoff 2 h), it is a late cancellation');
select is((select string_agg(concat_ws(':', status, late_cancel, cancelled_by), ',' order by id) from public.bookings
           where id in ('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002')),
  'cancelled:t:player,cancelled:f:player', 'both are recorded as cancelled by the player');
select is(public.cancel_booking((:'b1'::jsonb ->> 'booking_id')::uuid) ->> 'error', 'not_found',
  'a player cannot cancel someone else''s booking');
select is(public.cancel_booking('aaaaaaaa-0000-0000-0000-000000000002') ->> 'error', 'not_found',
  'a cancelled booking cannot be cancelled again');

-- ---------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select throws_ok(format($$ select public.staff_book(%L, %L, 60, 2, null, 'Guest') $$, (:'lanes'::uuid[])[1], tests.at('11:00')),
  '42501', 'not_authorized', 'staff_book: players cannot book for others');
select throws_ok($$ select public.staff_set_booking_status('aaaaaaaa-0000-0000-0000-000000000003', 'no_show') $$,
  '42501', 'not_authorized', 'players cannot set a booking status');
select throws_ok(format($$ select public.staff_block_resources(array[%L]::uuid[], %L, %L, 'maintenance') $$,
                        (:'lanes'::uuid[])[1], tests.at('10:00'), tests.at('11:00')),
  '42501', 'not_authorized', 'players cannot block lanes');
select tests.login(:'sam', 'aal1');
select throws_ok(format($$ select public.staff_book(%L, %L, 60, 2, null, 'Guest') $$, (:'lanes'::uuid[])[1], tests.at('11:00')),
  '42501', 'not_authorized', 'staff without the second factor cannot book for others');

select tests.login(:'sam', 'aal2');
select public.staff_book((:'lanes'::uuid[])[1], tests.at('11:00'), 60, 4, null, ' Mr Phone ', '+41 79 000 00 00') as phone \gset
select ok((:'phone'::jsonb ->> 'ok')::boolean, 'staff_book: a phone booking under a guest name');
select is((select concat_ws('|', guest_name, guest_phone, player_id is null, created_by) from public.bookings
           where id = (:'phone'::jsonb ->> 'booking_id')::uuid),
  concat_ws('|', 'Mr Phone', '+41 79 000 00 00', true, :'sam'), '... saved with the guest and the staff author');
select is(public.staff_book((:'lanes'::uuid[])[1], tests.at('11:30'), 60, 2, :'pia') ->> 'error', 'unavailable',
  'a staff booking cannot overlap either');
select is(public.staff_book((:'lanes'::uuid[])[2], tests.at('11:00'), 60, 9, :'pia') ->> 'error', 'party_size',
  'the lane''s capacity applies');
select is(public.staff_book((:'lanes'::uuid[])[2], tests.at('11:00'), 60, 2) ->> 'error', 'invalid',
  'a member or a guest name is required');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'booking.staff_create'
                  and target = :'phone'::jsonb ->> 'booking_id'), 'staff bookings are audited');
select tests.login(:'sam', 'aal2');

select is(public.staff_set_booking_status('aaaaaaaa-0000-0000-0000-000000000004', 'no_show') ->> 'error', 'invalid_change',
  'staff_set_booking_status: no no-show before the start and the grace period');
select is(public.staff_set_booking_status('aaaaaaaa-0000-0000-0000-000000000003', 'no_show') ->> 'ok', 'true',
  '20 minutes after the start (grace 15), staff confirm a no-show');
select is(public.staff_set_booking_status('aaaaaaaa-0000-0000-0000-000000000003', 'arrived') ->> 'ok', 'true',
  'a no-show can be corrected to arrived');
select is(public.staff_set_booking_status((:'phone'::jsonb ->> 'booking_id')::uuid, 'cancelled') ->> 'ok', 'true',
  'staff can cancel a booking');
select is((select cancelled_by from public.bookings where id = (:'phone'::jsonb ->> 'booking_id')::uuid), 'staff',
  '... recorded as cancelled by staff');
select is(public.staff_set_booking_status((:'phone'::jsonb ->> 'booking_id')::uuid, 'arrived') ->> 'error', 'invalid_change',
  'a cancelled booking cannot be marked arrived');

-- Blocks: Pia's 12:00 booking is on lane 1.
select public.staff_block_resources(array[(:'lanes'::uuid[])[1], (:'lanes'::uuid[])[2]], tests.at('11:45'), tests.at('14:00'),
  'private_event', 'Company party') as blocked \gset
select is(:'blocked'::jsonb ->> 'error', 'overlaps', 'staff_block_resources: overlapping bookings are listed first');
select is(jsonb_array_length(:'blocked'::jsonb -> 'bookings'), 1, '... here Pia''s 12:00 booking');
select is_empty('select 1 from public.resource_blocks', '... and nothing is blocked yet');
select is(public.staff_block_resources(array[(:'lanes'::uuid[])[1], (:'lanes'::uuid[])[2]], tests.at('11:45'), tests.at('14:00'),
  'private_event', 'Company party', true) ->> 'cancelled', '1', 'with the choice to cancel them, the block is set');
select is((select concat_ws(':', status, cancelled_by) from public.bookings
           where player_id = :'pia' and lower(period) = tests.at('12:00')),
  'cancelled:club', 'the booking is cancelled by the club');
select is(public.staff_block_resources(array[(:'lanes'::uuid[])[1]], tests.at('13:00'), tests.at('15:00'), 'maintenance')
  ->> 'error', 'already_blocked', 'blocks cannot overlap');
select is(public.staff_block_resources(array[(:'lanes'::uuid[])[1]], tests.at('15:00'), tests.at('13:00'), 'maintenance')
  ->> 'error', 'invalid', 'a block must end after it starts');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'resource_blocks.insert'), 'blocks are audited');

select is((select count(*)::int from public.resource_blocks), 2, 'resource_blocks_select_staff: staff see blocks');
select tests.login(:'lou');
select is((select resource_ids from public.available_slots('traditional_lane', tests.day(), 2, 60) where starts_at = tests.at('12:00')),
  array[(:'lanes'::uuid[])[3]], 'blocked lanes are not offered');
select tests.login(:'sam', 'aal2');
select is(public.staff_remove_block((select id from public.resource_blocks where resource_id = (:'lanes'::uuid[])[2])) ->> 'ok',
  'true', 'staff_remove_block: a block can be removed');

-- ---------------------------------------------------------------------------
-- Check-in marks the booking arrived (6.1)
-- ---------------------------------------------------------------------------
set local role postgres;
select is(app.record_visit(:'lou', 'self', null) ->> 'status', 'checked_in', 'Lou checks in');
select is((select status::text from public.bookings where id = 'aaaaaaaa-0000-0000-0000-000000000004'), 'arrived',
  'app.bookings_on_visit: a booking starting within 30 minutes is marked arrived');
insert into public.bookings (id, resource_id, player_id, period, party_size)
values ('aaaaaaaa-0000-0000-0000-000000000005', (:'lanes'::uuid[])[3], :'pia',
        tstzrange(now() + interval '2 hours', now() + interval '3 hours'), 2);
select app.record_visit(:'pia', 'self', null);
select is((select status::text from public.bookings where id = 'aaaaaaaa-0000-0000-0000-000000000005'), 'confirmed',
  'a booking later in the day is left as it is');
select tests.login(:'pia');
select throws_ok(format($$ select public.staff_player_bookings_today(%L) $$, :'lou'), '42501', 'not_authorized',
  'staff_player_bookings_today: players cannot read another player''s day');
-- Lou's bookings start 20 minutes before and after now: close to the change of club day
-- one of them belongs to the other day, so the expected list is read from the table.
set local role postgres;
select coalesce(jsonb_agg(status::text order by lower(period)), '[]')::text as lou_today
from public.bookings
where player_id = :'lou' and app.visit_day(lower(period)) = app.visit_day() \gset
select tests.login(:'sam', 'aal2');
select is((select jsonb_agg(e ->> 'status') from jsonb_array_elements(public.staff_player_bookings_today(:'lou')) e),
  nullif(:'lou_today', '[]')::jsonb, 'staff see the player''s bookings of the club day for the card');
set local role postgres;


-- Helpers
select is((select count(*)::int from app.slot_starts(tests.day(), 60)), 25, 'app.slot_starts: 10:00 to 22:00 every 30 min');
select ok(app.bookable_start(tests.at('18:30'), 60) and not app.bookable_start(tests.at('22:30'), 60),
  'app.bookable_start: only starts that end by closing');
select is((select count(*)::int from app.free_resources('traditional_lane', tstzrange(tests.at('21:00'), tests.at('22:00')), 2)), 3,
  'app.free_resources: every lane is free at 21:00');

-- Live calendar: a change sends a signal with no booking data.
select is((select count(*)::int from realtime.messages where topic = 'calendar' and event = 'changed'
           and payload - 'id' = '{}'::jsonb and not private) > 0, true,
  'app.signal_calendar_change: changes send an empty public signal on the calendar topic');
select is_empty($$ select 1 from realtime.messages where topic = 'calendar' and payload - 'id' <> '{}'::jsonb $$,
  '... which never carries booking data');

select * from finish();
rollback;
