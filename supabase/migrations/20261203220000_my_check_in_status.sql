-- The signed-in player's check-in status for the current opening day (task 6.3:
-- resource codes require being checked in). The client cannot compute the visit
-- day itself, since it depends on the opening hours.
create or replace function public.my_check_in_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return jsonb_build_object('visit_day', app.visit_day(), 'checked_in', app.is_checked_in(auth.uid()));
end;
$$;
revoke execute on function public.my_check_in_status() from public, anon;
grant execute on function public.my_check_in_status() to authenticated;
