-- Opening-hour helpers (task 5.3). Every "is the club open / which day is it"
-- question goes through these, in Europe/Zurich time, so midnight and DST edge
-- cases are handled in one place.

-- Opening ranges of an opening day as instants. A dated exception replaces the
-- weekly hours (closed = no rows). closes <= opens means closing after midnight.
create or replace function app.opening_window(p_day date)
returns table (opens_at timestamptz, closes_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with ranges as (
    select e.opens, e.closes
    from public.opening_exceptions e
    where e.day = p_day and not e.closed
    union all
    select h.opens, h.closes
    from public.opening_hours h
    where h.weekday = extract(isodow from p_day)
      and not exists (select 1 from public.opening_exceptions e where e.day = p_day)
  )
  select (p_day + r.opens) at time zone 'Europe/Zurich',
         ((p_day + case when r.closes <= r.opens then 1 else 0 end) + r.closes) at time zone 'Europe/Zurich'
  from ranges r
  order by 1
$$;

-- The opening day a moment belongs to: the previous day while its after-midnight
-- range is still running, otherwise the Zurich calendar date.
create or replace function app.visit_day(p_ts timestamptz default now())
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from app.opening_window(((p_ts at time zone 'Europe/Zurich')::date - 1)) w
      where p_ts >= w.opens_at and p_ts < w.closes_at)
    then (p_ts at time zone 'Europe/Zurich')::date - 1
    else (p_ts at time zone 'Europe/Zurich')::date
  end
$$;

-- Whether the club is open at a moment.
create or replace function app.is_open(p_ts timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.opening_window(app.visit_day(p_ts)) w
    where p_ts >= w.opens_at and p_ts < w.closes_at)
$$;

revoke execute on function app.opening_window(date), app.visit_day(timestamptz), app.is_open(timestamptz) from public, anon;
grant execute on function app.opening_window(date), app.visit_day(timestamptz), app.is_open(timestamptz)
  to authenticated, service_role;
