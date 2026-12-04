-- Bookings and resource blocks (task 10.1), and booking arrival at check-in (6.1).
--
-- Two active bookings can never overlap on a resource: an exclusion constraint
-- refuses it, even under concurrency. Bookings and blocks live in two tables, so
-- every write that can collide takes a per-resource lock first and checks the other
-- table inside it.

create extension if not exists btree_gist with schema extensions;

create type public.booking_status as enum ('confirmed', 'arrived', 'completed', 'cancelled', 'no_show');

create table public.bookings (
  id           uuid primary key default gen_random_uuid(),
  resource_id  uuid not null references public.resources (id),
  player_id    uuid references public.profiles (id) on delete cascade,
  guest_name   text check (char_length(btrim(guest_name)) between 1 and 80),
  guest_phone  text check (guest_phone ~ '^\+?[0-9][0-9 ]{5,19}$'),
  period       tstzrange not null check (not isempty(period) and lower_inc(period) and not upper_inc(period)),
  party_size   int not null check (party_size between 1 and 40),
  note         text check (char_length(note) <= 200),
  status       public.booking_status not null default 'confirmed',
  late_cancel  boolean not null default false,
  cancelled_by text check (cancelled_by in ('player', 'staff', 'club')),
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (player_id is not null or guest_name is not null),
  check ((status = 'cancelled') = (cancelled_by is not null)),
  constraint bookings_no_overlap exclude using gist (resource_id with =, period with &&)
    where (status in ('confirmed', 'arrived'))
);
create index bookings_player_idx on public.bookings (player_id, lower(period));
create index bookings_period_idx on public.bookings using gist (period);
alter table public.bookings enable row level security;
revoke all on public.bookings from anon, authenticated;
grant select on public.bookings to authenticated;
create policy bookings_select_own on public.bookings
  for select to authenticated using (player_id = auth.uid() and app.session_verified());
create policy bookings_select_staff on public.bookings
  for select to authenticated using (app.is_staff());
create trigger bookings_touch_updated_at before update on public.bookings
  for each row execute function app.touch_updated_at();

create table public.resource_blocks (
  id          uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources (id),
  period      tstzrange not null check (not isempty(period) and lower_inc(period) and not upper_inc(period)),
  reason      text not null check (reason in ('maintenance', 'private_event', 'tournament', 'other')),
  note        text check (char_length(note) <= 200),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint resource_blocks_no_overlap exclude using gist (resource_id with =, period with &&)
);
alter table public.resource_blocks enable row level security;
revoke all on public.resource_blocks from anon, authenticated;
grant select on public.resource_blocks to authenticated;
create policy resource_blocks_select_staff on public.resource_blocks
  for select to authenticated using (app.is_staff());
create trigger resource_blocks_audit after insert or update or delete on public.resource_blocks
  for each row execute function app.audit_config_change();

-- ---------------------------------------------------------------------------
-- Availability
-- ---------------------------------------------------------------------------

-- Start times on the slot grid of a club day, for a duration that fits before closing.
create or replace function app.slot_starts(p_day date, p_duration int)
returns setof timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select s
  from app.opening_window(p_day) w,
       generate_series(w.opens_at, w.closes_at - make_interval(mins => p_duration),
                       make_interval(mins => app.setting_int('booking.slot_minutes'))) s
$$;

-- Whether a player may book this start: on the grid, within the notice and horizon.
create or replace function app.bookable_start(p_start timestamptz, p_duration int, p_now timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_start >= p_now + make_interval(mins => app.setting_int('booking.min_notice_minutes'))
     and p_start <= p_now + make_interval(days => app.setting_int('booking.horizon_days'))
     and exists (
       select 1 from unnest(array[(p_start at time zone 'Europe/Zurich')::date,
                                  (p_start at time zone 'Europe/Zurich')::date - 1]) d,
                     app.slot_starts(d, p_duration) s
       where s = p_start)
$$;

-- Active resources of a type that hold the party and are free for the whole period,
-- by display order. A booking being modified does not block itself.
create or replace function app.free_resources(
  p_type public.resource_type, p_period tstzrange, p_party int, p_ignore uuid default null)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.id
  from public.resources r
  where r.type = p_type and r.active
    and p_party between r.min_capacity and r.max_capacity
    and not exists (select 1 from public.bookings b
                    where b.resource_id = r.id and b.status in ('confirmed', 'arrived')
                      and b.period && p_period and b.id is distinct from p_ignore)
    and not exists (select 1 from public.resource_blocks k
                    where k.resource_id = r.id and k.period && p_period)
  order by r.display_order, r.name
$$;

-- Start times a player can book on a club day, each with the free resources.
create or replace function public.available_slots(
  p_type public.resource_type, p_day date, p_party int, p_duration int)
returns table (starts_at timestamptz, resource_ids uuid[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_duration is null or not (to_jsonb(p_duration) <@ app.setting('booking.durations_minutes'))
     or p_party is null or p_party < 1 then
    return;
  end if;
  return query
    select s, f.ids
    from app.slot_starts(p_day, p_duration) s,
         lateral (select array_agg(x) as ids
                  from app.free_resources(p_type, tstzrange(s, s + make_interval(mins => p_duration)), p_party) x) f
    where app.bookable_start(s, p_duration) and f.ids is not null
    order by s;
end;
$$;

-- Up to 3 other start times on the same club day, nearest first (after a refusal).
create or replace function app.alternatives(
  p_type public.resource_type, p_start timestamptz, p_duration int, p_party int)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(a.starts_at order by abs(extract(epoch from a.starts_at - p_start))), '[]')
  from (select s.starts_at from public.available_slots(p_type, app.visit_day(p_start), p_party, p_duration) s
        order by abs(extract(epoch from s.starts_at - p_start)) limit 3) a
$$;

-- ---------------------------------------------------------------------------
-- Player RPCs
-- ---------------------------------------------------------------------------

create or replace function public.book_resource(
  p_type public.resource_type, p_starts_at timestamptz, p_duration int, p_party int,
  p_resource uuid default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  span tstzrange := tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_duration));
  max_party int;
  chosen uuid;
  new_id uuid;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not app.rate_limit('booking:' || auth.uid(), 10, interval '1 minute') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if p_duration is null or not (to_jsonb(p_duration) <@ app.setting('booking.durations_minutes'))
     or p_party is null or p_party < 1 or p_starts_at is null or char_length(p_note) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select max(max_capacity) into max_party from public.resources where type = p_type and active;
  if p_party > coalesce(max_party, 0) then
    return jsonb_build_object('ok', false, 'error', 'party_too_large', 'max_party', coalesce(max_party, 0));
  end if;
  if not app.bookable_start(p_starts_at, p_duration) then
    return jsonb_build_object('ok', false, 'error', 'not_bookable');
  end if;
  -- One player books one at a time, so the limit cannot be passed by parallel calls.
  perform pg_advisory_xact_lock(hashtext('bookings-of:' || auth.uid()));
  if (select count(*) from public.bookings
      where player_id = auth.uid() and status = 'confirmed' and upper(bookings.period) > now())
     >= app.setting_int('booking.max_active_per_player') then
    return jsonb_build_object('ok', false, 'error', 'limit_reached',
                              'max', app.setting_int('booking.max_active_per_player'));
  end if;

  for chosen in select f from app.free_resources(p_type, span, p_party) f
                where p_resource is null or f = p_resource loop
    perform pg_advisory_xact_lock(hashtext('resource:' || chosen));
    -- Checked again under the lock: a block or booking may have just been added.
    if chosen in (select f from app.free_resources(p_type, span, p_party) f) then
      begin
        insert into public.bookings (resource_id, player_id, period, party_size, note, created_by)
        values (chosen, auth.uid(), span, p_party, nullif(btrim(p_note), ''), auth.uid())
        returning id into new_id;
        return jsonb_build_object('ok', true, 'booking_id', new_id, 'resource_id', chosen,
                                  'starts_at', lower(span), 'ends_at', upper(span));
      exception when exclusion_violation then
        null; -- taken meanwhile: try the next one
      end;
    end if;
  end loop;
  return jsonb_build_object('ok', false, 'error', 'unavailable',
                            'alternatives', app.alternatives(p_type, p_starts_at, p_duration, p_party));
end;
$$;

-- Moves a confirmed booking (time, duration, party), until the free-cancellation
-- cutoff. Either the new slot is secured or the booking is left as it was.
create or replace function public.modify_booking(
  p_booking uuid, p_starts_at timestamptz, p_duration int, p_party int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  rtype public.resource_type;
  span tstzrange := tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_duration));
  chosen uuid;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not app.rate_limit('booking:' || auth.uid(), 10, interval '1 minute') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  select * into b from public.bookings where id = p_booking and player_id = auth.uid() for update;
  if not found or b.status <> 'confirmed' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if now() > lower(b.period) - make_interval(mins => app.setting_int('booking.free_cancel_minutes')) then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  if p_duration is null or not (to_jsonb(p_duration) <@ app.setting('booking.durations_minutes'))
     or p_party is null or p_party < 1 or p_starts_at is null
     or not app.bookable_start(p_starts_at, p_duration) then
    return jsonb_build_object('ok', false, 'error', 'not_bookable');
  end if;
  select type into rtype from public.resources where id = b.resource_id;

  -- The same resource if it is still free, otherwise another of the same type.
  for chosen in select f from app.free_resources(rtype, span, p_party, b.id) f
                order by f = b.resource_id desc loop
    perform pg_advisory_xact_lock(hashtext('resource:' || chosen));
    if chosen in (select f from app.free_resources(rtype, span, p_party, b.id) f) then
      begin
        update public.bookings set resource_id = chosen, period = span, party_size = p_party
        where id = b.id;
        return jsonb_build_object('ok', true, 'booking_id', b.id, 'resource_id', chosen,
                                  'starts_at', lower(span), 'ends_at', upper(span));
      exception when exclusion_violation then
        null;
      end;
    end if;
  end loop;
  return jsonb_build_object('ok', false, 'error', 'unavailable',
                            'alternatives', app.alternatives(rtype, p_starts_at, p_duration, p_party));
end;
$$;

-- Cancels the player's own confirmed booking before it starts. After the
-- free-cancellation cutoff, it is recorded as a late cancellation.
create or replace function public.cancel_booking(p_booking uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  late boolean;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking and player_id = auth.uid() for update;
  if not found or b.status <> 'confirmed' or now() >= lower(b.period) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  late := now() > lower(b.period) - make_interval(mins => app.setting_int('booking.free_cancel_minutes'));
  update public.bookings set status = 'cancelled', cancelled_by = 'player', late_cancel = late where id = b.id;
  return jsonb_build_object('ok', true, 'late', late);
end;
$$;

-- The player's bookings, upcoming first (soonest first), then past ones (latest first).
create or replace function public.my_bookings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'resource_id', r.id, 'resource_name', r.name, 'resource_type', r.type,
           'starts_at', lower(b.period), 'ends_at', upper(b.period), 'party_size', b.party_size,
           'note', b.note, 'status', b.status, 'late_cancel', b.late_cancel,
           'cancelled_by', b.cancelled_by, 'upcoming', upper(b.period) > now())
         order by upper(b.period) <= now(),
                  case when upper(b.period) > now() then lower(b.period) end,
                  lower(b.period) desc), '[]')
  from public.bookings b join public.resources r on r.id = b.resource_id
  where b.player_id = auth.uid() and app.session_verified()
$$;

-- ---------------------------------------------------------------------------
-- Staff RPCs
-- ---------------------------------------------------------------------------

-- A booking made by staff (walk-in or phone), for a member or a guest. Opening
-- hours, grid, notice and limits do not apply; capacity, blocks and overlaps do.
create or replace function public.staff_book(
  p_resource uuid, p_starts_at timestamptz, p_minutes int, p_party int,
  p_player uuid default null, p_guest_name text default null, p_guest_phone text default null,
  p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.resources;
  span tstzrange;
  new_id uuid;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select * into r from public.resources where id = p_resource and active;
  if not found or p_starts_at is null or p_minutes is null or p_minutes not between 15 and 720
     or (p_player is null) = (nullif(btrim(p_guest_name), '') is null)
     or (p_player is not null and not exists (select 1 from public.profiles where id = p_player)) then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if p_party is null or p_party not between r.min_capacity and r.max_capacity then
    return jsonb_build_object('ok', false, 'error', 'party_size', 'min_party', r.min_capacity,
                              'max_party', r.max_capacity);
  end if;
  span := tstzrange(p_starts_at, p_starts_at + make_interval(mins => p_minutes));
  perform pg_advisory_xact_lock(hashtext('resource:' || r.id));
  if not (r.id in (select f from app.free_resources(r.type, span, p_party) f)) then
    return jsonb_build_object('ok', false, 'error', 'unavailable');
  end if;
  begin
    insert into public.bookings (resource_id, player_id, guest_name, guest_phone, period, party_size, note, created_by)
    values (r.id, p_player, nullif(btrim(p_guest_name), ''), nullif(btrim(p_guest_phone), ''), span, p_party,
            nullif(btrim(p_note), ''), auth.uid())
    returning id into new_id;
  exception when exclusion_violation then
    return jsonb_build_object('ok', false, 'error', 'unavailable');
  when check_violation then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end;
  perform audit.write('booking.staff_create', auth.uid(), null, new_id::text, null,
                      jsonb_build_object('resource', r.id, 'period', span::text, 'guest', p_player is null),
                      'business');
  return jsonb_build_object('ok', true, 'booking_id', new_id);
end;
$$;

-- Staff mark a booking arrived, no-show (after the grace period) or cancelled.
create or replace function public.staff_set_booking_status(p_booking uuid, p_status public.booking_status)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_status = 'arrived' and b.status in ('confirmed', 'no_show') then
    update public.bookings set status = 'arrived' where id = b.id;
  elsif p_status = 'no_show' and b.status = 'confirmed'
        and now() >= lower(b.period) + make_interval(mins => app.setting_int('booking.no_show_grace_minutes')) then
    update public.bookings set status = 'no_show' where id = b.id;
  elsif p_status = 'cancelled' and b.status = 'confirmed' then
    update public.bookings set status = 'cancelled', cancelled_by = 'staff' where id = b.id;
  else
    return jsonb_build_object('ok', false, 'error', 'invalid_change');
  end if;
  perform audit.write('booking.status', auth.uid(), null, b.id::text,
                      jsonb_build_object('status', b.status), jsonb_build_object('status', p_status), 'business');
  return jsonb_build_object('ok', true);
end;
$$;

-- Blocks resources for a time range. Overlapping bookings are listed and nothing is
-- blocked, unless p_cancel_bookings: then they are cancelled by the club.
create or replace function public.staff_block_resources(
  p_resources uuid[], p_from timestamptz, p_to timestamptz, p_reason text,
  p_note text default null, p_cancel_bookings boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  span tstzrange;
  rid uuid;
  overlapping jsonb;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '14 days'
     or coalesce(cardinality(p_resources), 0) = 0
     or p_reason not in ('maintenance', 'private_event', 'tournament', 'other')
     or exists (select 1 from unnest(p_resources) x where x not in (select id from public.resources)) then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  span := tstzrange(p_from, p_to);
  foreach rid in array (select array_agg(distinct x order by x) from unnest(p_resources) x) loop
    perform pg_advisory_xact_lock(hashtext('resource:' || rid));
  end loop;
  if exists (select 1 from public.resource_blocks
             where resource_id = any(p_resources) and resource_blocks.period && span) then
    return jsonb_build_object('ok', false, 'error', 'already_blocked');
  end if;
  select jsonb_agg(jsonb_build_object('id', b.id, 'resource_id', b.resource_id,
                                      'starts_at', lower(b.period), 'ends_at', upper(b.period),
                                      'party_size', b.party_size) order by lower(b.period))
  into overlapping
  from public.bookings b
  where b.resource_id = any(p_resources) and b.status in ('confirmed', 'arrived') and b.period && span;
  if overlapping is not null and not p_cancel_bookings then
    return jsonb_build_object('ok', false, 'error', 'overlaps', 'bookings', overlapping);
  end if;
  update public.bookings set status = 'cancelled', cancelled_by = 'club'
  where resource_id = any(p_resources) and status in ('confirmed', 'arrived') and bookings.period && span;
  insert into public.resource_blocks (resource_id, period, reason, note, created_by)
  select distinct x, span, p_reason, nullif(btrim(p_note), ''), auth.uid() from unnest(p_resources) x;
  return jsonb_build_object('ok', true, 'cancelled', coalesce(jsonb_array_length(overlapping), 0));
end;
$$;

create or replace function public.staff_remove_block(p_block uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  delete from public.resource_blocks where id = p_block;
  return jsonb_build_object('ok', found);
end;
$$;

-- The player's bookings on the current club day, for the player card (15.2).
create or replace function public.staff_player_bookings_today(p_player uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', b.id, 'resource_name', r.name, 'starts_at', lower(b.period), 'ends_at', upper(b.period),
             'party_size', b.party_size, 'status', b.status) order by lower(b.period)), '[]')
    from public.bookings b join public.resources r on r.id = b.resource_id
    where b.player_id = p_player and b.status in ('confirmed', 'arrived', 'no_show')
      and app.visit_day(lower(b.period)) = app.visit_day());
end;
$$;

-- ---------------------------------------------------------------------------
-- Check-in marks the booking arrived (6.1): one starting within 30 minutes or
-- already in progress.
-- ---------------------------------------------------------------------------
create or replace function app.bookings_on_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.bookings set status = 'arrived'
  where player_id = new.player_id and status = 'confirmed'
    and lower(period) <= now() + interval '30 minutes' and upper(period) > now();
  return null;
end;
$$;
create trigger visits_mark_booking_arrived after insert on public.visits
  for each row execute function app.bookings_on_visit();

revoke execute on function app.slot_starts(date, int), app.bookable_start(timestamptz, int, timestamptz),
  app.free_resources(public.resource_type, tstzrange, int, uuid),
  app.alternatives(public.resource_type, timestamptz, int, int), app.bookings_on_visit()
  from public, anon, authenticated;
revoke execute on function
  public.available_slots(public.resource_type, date, int, int),
  public.book_resource(public.resource_type, timestamptz, int, int, uuid, text),
  public.modify_booking(uuid, timestamptz, int, int),
  public.cancel_booking(uuid),
  public.my_bookings(),
  public.staff_book(uuid, timestamptz, int, int, uuid, text, text, text),
  public.staff_set_booking_status(uuid, public.booking_status),
  public.staff_block_resources(uuid[], timestamptz, timestamptz, text, text, boolean),
  public.staff_remove_block(uuid),
  public.staff_player_bookings_today(uuid)
  from public, anon;
grant execute on function
  public.available_slots(public.resource_type, date, int, int),
  public.book_resource(public.resource_type, timestamptz, int, int, uuid, text),
  public.modify_booking(uuid, timestamptz, int, int),
  public.cancel_booking(uuid),
  public.my_bookings(),
  public.staff_book(uuid, timestamptz, int, int, uuid, text, text, text),
  public.staff_set_booking_status(uuid, public.booking_status),
  public.staff_block_resources(uuid[], timestamptz, timestamptz, text, text, boolean),
  public.staff_remove_block(uuid),
  public.staff_player_bookings_today(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Live staff calendar: a change signal without data. The back-office keeps the
-- staff session in HttpOnly cookies, so the browser holds no token to read rows
-- through Realtime. It listens to this public broadcast, which says only that
-- something changed, and reloads the calendar through the server.
-- ---------------------------------------------------------------------------
create or replace function app.signal_calendar_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'calendar', false);
  return null;
end;
$$;
revoke execute on function app.signal_calendar_change() from public, anon, authenticated;
create trigger bookings_signal_calendar after insert or update or delete on public.bookings
  for each statement execute function app.signal_calendar_change();
create trigger resource_blocks_signal_calendar after insert or update or delete on public.resource_blocks
  for each statement execute function app.signal_calendar_change();
