-- Default venue data (task 5.2).
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

select results_eq($$ select count(*)::int from public.resources where type = 'electronic_lane' and min_capacity = 2 and max_capacity = 8 $$,
  array[7], '7 electronic lanes for 2–8 players');
select results_eq($$ select count(*)::int from public.resources where type = 'traditional_lane' and min_capacity = 2 and max_capacity = 8 $$,
  array[3], '3 traditional lanes for 2–8 players');
select results_eq($$ select count(*)::int from public.resources where type = 'table' and max_capacity = 4 $$,
  array[6], '6 tables of 4 seats');
select results_eq($$ select count(distinct code)::int from public.resources $$, array[16], 'every resource has its own code');
select results_eq('select count(*)::int from public.settings', array[23], 'every default parameter is present');
select results_eq($$ select count(distinct weekday)::int from public.opening_hours $$, array[6], 'opening hours on 6 weekdays');
select is_empty($$ select 1 from public.opening_hours where weekday = 1 $$, 'closed on Mondays by default');

select * from finish();
rollback;
