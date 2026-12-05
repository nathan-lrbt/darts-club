-- Database check behind the health Edge Function (task 15.7).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

select ok(has_function_privilege('service_role', 'public.health_ping()', 'execute'),
  'the service role (the health function) may call health_ping');
select ok(not has_function_privilege('anon', 'public.health_ping()', 'execute'),
  'anonymous callers may not call health_ping');
select ok(not has_function_privilege('authenticated', 'public.health_ping()', 'execute'),
  'signed-in users may not call health_ping');

set local role service_role;
select is(public.health_ping(), 1, 'health_ping answers 1');

select * from finish();
rollback;
