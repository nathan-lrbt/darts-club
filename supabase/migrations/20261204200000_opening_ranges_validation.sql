-- Opening ranges entered from the admin pages (task 5.4): at most 4 per day, each a
-- valid "HH:MM" pair, and no two overlapping. A range that closes at or before it
-- opens runs past midnight (17:00–02:00), as app.opening_window reads it.

-- Returns null when the ranges are valid, otherwise the error code to raise.
create or replace function app.opening_ranges_error(p_ranges jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  r jsonb;
  o int;
  c int;
  spans int4range[] := '{}'::int4range[];
  s int4range;
begin
  if p_ranges is null or jsonb_typeof(p_ranges) <> 'array' then
    return 'invalid_ranges';
  end if;
  if jsonb_array_length(p_ranges) > 4 then
    return 'too_many_ranges';
  end if;
  for r in select * from jsonb_array_elements(p_ranges) loop
    if jsonb_typeof(r) <> 'object'
       or coalesce(r ->> 'opens', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$'
       or coalesce(r ->> 'closes', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$' then
      return 'invalid_ranges';
    end if;
    o := split_part(r ->> 'opens', ':', 1)::int * 60 + split_part(r ->> 'opens', ':', 2)::int;
    c := split_part(r ->> 'closes', ':', 1)::int * 60 + split_part(r ->> 'closes', ':', 2)::int;
    if o = c then
      return 'invalid_ranges';
    end if;
    if c < o then
      c := c + 1440;
    end if;
    foreach s in array spans loop
      if s && int4range(o, c) then
        return 'overlapping_ranges';
      end if;
    end loop;
    spans := spans || int4range(o, c);
  end loop;
  return null;
end;
$$;
revoke execute on function app.opening_ranges_error(jsonb) from public, anon, authenticated;

-- An empty list closes the weekday.
create or replace function public.admin_set_opening_hours(p_weekday smallint, p_ranges jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  problem text;
begin
  perform app.require_admin();
  if p_weekday is null or p_weekday not between 1 and 7 then
    raise exception 'invalid_weekday' using errcode = '22023';
  end if;
  problem := app.opening_ranges_error(p_ranges);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  delete from public.opening_hours where weekday = p_weekday;
  insert into public.opening_hours (weekday, opens, closes)
  select p_weekday, (r ->> 'opens')::time, (r ->> 'closes')::time
  from jsonb_array_elements(p_ranges) r;
end;
$$;

create or replace function public.admin_set_opening_exception(
  p_day date, p_closed boolean, p_ranges jsonb default '[]', p_note jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  problem text;
begin
  perform app.require_admin();
  if p_day is null or p_closed is null then
    raise exception 'invalid_exception' using errcode = '22023';
  end if;
  if p_note is not null and not app.is_localized(p_note) then
    raise exception 'invalid_note' using errcode = '22023';
  end if;
  if not p_closed then
    problem := coalesce(app.opening_ranges_error(p_ranges),
                        case when jsonb_array_length(p_ranges) = 0 then 'invalid_ranges' end);
    if problem is not null then
      raise exception '%', problem using errcode = '22023';
    end if;
  end if;
  delete from public.opening_exceptions where day = p_day;
  if p_closed then
    insert into public.opening_exceptions (day, closed, note) values (p_day, true, p_note);
  else
    insert into public.opening_exceptions (day, closed, opens, closes, note)
    select p_day, false, (r ->> 'opens')::time, (r ->> 'closes')::time, p_note
    from jsonb_array_elements(p_ranges) r;
  end if;
end;
$$;
