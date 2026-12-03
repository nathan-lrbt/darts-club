-- Opening-hour helpers (task 5.3). Uses the seeded hours: Friday 17:00–02:00, Monday closed.
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

-- Friday 4 Dec 2026, 17:00–02:00 (winter, UTC+1)
select results_eq($$ select opens_at, closes_at from app.opening_window('2026-12-04') $$,
  $$ values ('2026-12-04 17:00+01'::timestamptz, '2026-12-05 02:00+01'::timestamptz) $$,
  'opening_window: Friday 17:00–02:00 ends on Saturday');
select ok(app.is_open('2026-12-04 17:00+01'), 'is_open: at opening time');
select ok(app.is_open('2026-12-05 01:30+01'), 'is_open: after midnight, before closing');
select ok(not app.is_open('2026-12-05 02:00+01'), 'is_open: closed at closing time');
select ok(not app.is_open('2026-12-04 16:59+01'), 'is_open: closed before opening');
select is(app.visit_day('2026-12-05 01:30+01'), '2026-12-04'::date, 'visit_day: 01:30 Saturday counts for Friday');
select is(app.visit_day('2026-12-05 03:00+01'), '2026-12-05'::date, 'visit_day: after closing it is the new day');
select is(app.visit_day('2026-12-04 23:00+01'), '2026-12-04'::date, 'visit_day: evening is the same day');

-- Monday closed
select is_empty($$ select * from app.opening_window('2026-12-07') $$, 'opening_window: no range on a closed weekday');
select ok(not app.is_open('2026-12-07 19:00+01'), 'is_open: closed on Monday');

-- Exceptions
insert into public.opening_exceptions (day, closed) values ('2026-12-25', true);
insert into public.opening_exceptions (day, closed, opens, closes) values ('2026-12-31', false, '18:00', '04:00');
select is_empty($$ select * from app.opening_window('2026-12-25') $$, 'a closed exception overrides the Friday hours');
select ok(not app.is_open('2026-12-25 20:00+01'), 'is_open: closed on 25 December');
select ok(app.is_open('2027-01-01 03:30+01'), 'special hours: open until 04:00 on New Year''s night');

-- DST
select is((select closes_at - opens_at from app.opening_window('2027-03-27')), interval '9 hours',
  'spring forward: Saturday 17:00–02:00 still lasts 9 real hours (02:00 is read as 03:00 summer time)');
select ok(app.is_open('2026-10-25 01:30+02'), 'fall back: open at 01:30 summer time');
select is(app.visit_day('2026-10-25 01:30+01'), '2026-10-24'::date, 'fall back: repeated hour still counts for Saturday');

select * from finish();
rollback;
