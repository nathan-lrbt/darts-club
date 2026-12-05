-- Database check for the `health` Edge Function (task 15.7; observability spec, design
-- decision 24). It proves the database answers a query and returns nothing else. Only the
-- service role (the function's own key) may call it: it is not a public API.

create or replace function public.health_ping()
returns integer
language sql
stable
set search_path = ''
as $$
  select 1
$$;

revoke execute on function public.health_ping() from public, anon, authenticated;
grant execute on function public.health_ping() to service_role;
