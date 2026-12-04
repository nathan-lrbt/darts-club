-- The staff calendar on a staff tablet (task 4.10, third part; design decision 18).
--
-- Viewing needs an unlocked tablet (the back-office server signs for the staff member
-- who unlocked it); every change is confirmed with that member's PIN. Booking,
-- status changes and blocks move into internal functions that take the acting staff
-- member and the device; the staff functions keep their behaviour.

-- ---------------------------------------------------------------------------
-- Who acts, for audit triggers
-- ---------------------------------------------------------------------------

-- A tablet has no Supabase session, so device functions name the acting staff member
-- and the device for the rest of their transaction. A signed-in user always wins.
create or replace function app.acting_user()
returns uuid
language sql
stable
set search_path = ''
as $$
  select coalesce(auth.uid(), nullif(current_setting('app.acting_staff', true), '')::uuid)
$$;

create or replace function app.acting_device()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case when auth.uid() is null then nullif(current_setting('app.acting_device', true), '')::uuid end
$$;

create or replace function app.act_as(p_staff uuid, p_device uuid)
returns void
language sql
set search_path = ''
as $$
  select set_config('app.acting_staff', p_staff::text, true), set_config('app.acting_device', p_device::text, true)
$$;

create or replace function app.audit_config_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  pk text := coalesce(row_new, row_old) ->> coalesce(tg_argv[0], 'id');
begin
  perform audit.write(tg_table_name || '.' || lower(tg_op), app.acting_user(), app.acting_device(),
                      tg_table_name || ':' || pk, row_old, row_new, 'business');
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Shared internals
-- ---------------------------------------------------------------------------

create or replace function app.calendar_book(
  p_actor uuid, p_device uuid, p_resource uuid, p_starts_at timestamptz, p_minutes int, p_party int,
  p_player uuid, p_guest_name text, p_guest_phone text, p_note text)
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
            nullif(btrim(p_note), ''), p_actor)
    returning id into new_id;
  exception when exclusion_violation then
    return jsonb_build_object('ok', false, 'error', 'unavailable');
  when check_violation then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end;
  perform audit.write('booking.staff_create', p_actor, p_device, new_id::text, null,
                      jsonb_build_object('resource', r.id, 'period', span::text, 'guest', p_player is null),
                      'business');
  return jsonb_build_object('ok', true, 'booking_id', new_id);
end;
$$;

create or replace function app.calendar_set_status(p_actor uuid, p_device uuid, p_booking uuid, p_status public.booking_status)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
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
  perform audit.write('booking.status', p_actor, p_device, b.id::text,
                      jsonb_build_object('status', b.status), jsonb_build_object('status', p_status), 'business');
  return jsonb_build_object('ok', true);
end;
$$;

-- The block itself is audited by the resource_blocks trigger (app.acting_user()).
create or replace function app.calendar_block(
  p_actor uuid, p_resources uuid[], p_from timestamptz, p_to timestamptz, p_reason text,
  p_note text, p_cancel_bookings boolean)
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
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '14 days'
     or coalesce(cardinality(p_resources), 0) = 0
     or p_reason is null or p_reason not in ('maintenance', 'private_event', 'tournament', 'other')
     or exists (select 1 from unnest(p_resources) x where x is null or x not in (select id from public.resources)) then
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
  if overlapping is not null and not coalesce(p_cancel_bookings, false) then
    return jsonb_build_object('ok', false, 'error', 'overlaps', 'bookings', overlapping);
  end if;
  update public.bookings set status = 'cancelled', cancelled_by = 'club'
  where resource_id = any(p_resources) and status in ('confirmed', 'arrived') and bookings.period && span;
  insert into public.resource_blocks (resource_id, period, reason, note, created_by)
  select distinct x, span, p_reason, nullif(btrim(p_note), ''), p_actor from unnest(p_resources) x;
  return jsonb_build_object('ok', true, 'cancelled', coalesce(jsonb_array_length(overlapping), 0));
end;
$$;

-- One member by nickname, or by first and last name in either order (case ignored).
create or replace function app.find_member(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  q text := lower(btrim(coalesce(p_query, '')));
  first_word text := split_part(q, ' ', 1);
  rest text := btrim(substr(q, length(split_part(q, ' ', 1)) + 1));
  ids uuid[];
begin
  if q = '' or length(q) > 80 then
    return jsonb_build_object('error', 'invalid');
  end if;
  select array_agg(id) into ids from (select id from public.profiles where lower(nickname) = q limit 2) x;
  if ids is null and rest <> '' then
    select array_agg(id) into ids from (
      select id from public.profiles
      where (lower(first_name) = first_word and lower(last_name) = rest)
         or (lower(first_name) = rest and lower(last_name) = first_word)
      limit 2) x;
  end if;
  if ids is null then
    return jsonb_build_object('error', 'member_not_found');
  elsif cardinality(ids) > 1 then
    return jsonb_build_object('error', 'member_ambiguous');
  end if;
  return jsonb_build_object('id', ids[1]);
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff functions, unchanged behaviour
-- ---------------------------------------------------------------------------

create or replace function public.staff_book(
  p_resource uuid, p_starts_at timestamptz, p_minutes int, p_party int,
  p_player uuid default null, p_guest_name text default null, p_guest_phone text default null,
  p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return app.calendar_book(auth.uid(), null, p_resource, p_starts_at, p_minutes, p_party,
                           p_player, p_guest_name, p_guest_phone, p_note);
end;
$$;

create or replace function public.staff_set_booking_status(p_booking uuid, p_status public.booking_status)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return app.calendar_set_status(auth.uid(), null, p_booking, p_status);
end;
$$;

create or replace function public.staff_block_resources(
  p_resources uuid[], p_from timestamptz, p_to timestamptz, p_reason text,
  p_note text default null, p_cancel_bookings boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return app.calendar_block(auth.uid(), p_resources, p_from, p_to, p_reason, p_note, p_cancel_bookings);
end;
$$;

-- ---------------------------------------------------------------------------
-- The tablet
-- ---------------------------------------------------------------------------

-- The calendar of 1 to 7 days from p_from, shaped as the back-office reads the tables
-- (bookings with the member's name and phone): for the unlocked staff member only.
create or replace function public.device_calendar(p_secret text, p_staff uuid, p_from timestamptz, p_days int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller record;
  span tstzrange;
begin
  select * into caller from app.device_caller('device_calendar', p_secret, p_staff);
  if caller.problem is not null then
    return jsonb_build_object('ok', false, 'error', caller.problem);
  end if;
  if p_staff is null then
    return jsonb_build_object('ok', false, 'error', 'not_staff');
  end if;
  if p_from is null or p_days is null or p_days not between 1 and 7 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  span := tstzrange(p_from, p_from + make_interval(days => p_days));
  return jsonb_build_object(
    'ok', true,
    'grace', app.setting_int('booking.no_show_grace_minutes'),
    'resources', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', r.id, 'name', r.name, 'type', r.type, 'min_capacity', r.min_capacity,
               'max_capacity', r.max_capacity, 'active', r.active) order by r.display_order, r.name), '[]')
      from public.resources r),
    'bookings', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', b.id, 'resource_id', b.resource_id, 'period', b.period::text,
               'party_size', b.party_size, 'note', b.note, 'status', b.status,
               'guest_name', b.guest_name, 'guest_phone', b.guest_phone,
               'profiles', case when p.id is not null then jsonb_build_object(
                 'first_name', p.first_name, 'last_name', p.last_name,
                 'nickname', p.nickname, 'phone', p.phone) end)), '[]')
      from public.bookings b left join public.profiles p on p.id = b.player_id
      where b.period && span and b.status <> 'cancelled'),
    'blocks', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', k.id, 'resource_id', k.resource_id, 'period', k.period::text,
               'reason', k.reason, 'note', k.note)), '[]')
      from public.resource_blocks k
      where k.period && span));
end;
$$;

-- One change to the calendar on a tablet, confirmed with the acting member's PIN
-- (the 4.8 lockouts apply): book, status, block or unblock. Credited to the member,
-- with the tablet in the audit log.
create or replace function public.device_calendar_action(
  p_secret text, p_staff uuid, p_pin text, p_action text, p_args jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller record;
  outcome text;
  member jsonb;
  player uuid;
  a jsonb := coalesce(p_args, '{}');
begin
  select * into caller from app.device_caller('device_calendar_action', p_secret, p_staff);
  if caller.problem is not null then
    return jsonb_build_object('ok', false, 'error', caller.problem);
  end if;
  if p_staff is null then
    return jsonb_build_object('ok', false, 'error', 'not_staff');
  end if;
  if p_action is null or p_action not in ('book', 'status', 'block', 'unblock') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  outcome := app.verify_staff_pin(p_staff, p_pin, caller.device_id);
  if outcome <> 'ok' then
    return jsonb_build_object('ok', false, 'error', 'pin_' || outcome);
  end if;
  perform app.act_as(p_staff, caller.device_id);

  begin
    if p_action = 'book' then
      if nullif(a ->> 'member', '') is not null then
        member := app.find_member(a ->> 'member');
        if member ? 'error' then
          return jsonb_build_object('ok', false, 'error', member ->> 'error');
        end if;
        player := (member ->> 'id')::uuid;
      end if;
      return app.calendar_book(p_staff, caller.device_id, (a ->> 'resource')::uuid,
                               (a ->> 'starts_at')::timestamptz, (a ->> 'minutes')::int, (a ->> 'party')::int,
                               player, case when player is null then a ->> 'guest_name' end,
                               case when player is null then a ->> 'guest_phone' end, a ->> 'note');
    elsif p_action = 'status' then
      return app.calendar_set_status(p_staff, caller.device_id, (a ->> 'booking')::uuid,
                                     (a ->> 'status')::public.booking_status);
    elsif p_action = 'block' then
      return app.calendar_block(p_staff,
                                (select array_agg(x::uuid) from jsonb_array_elements_text(a -> 'resources') x),
                                (a ->> 'from')::timestamptz, (a ->> 'to')::timestamptz, a ->> 'reason',
                                a ->> 'note', coalesce((a ->> 'cancel')::boolean, false));
    else
      delete from public.resource_blocks where id = (a ->> 'block')::uuid;
      return jsonb_build_object('ok', found);
    end if;
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
                 or numeric_value_out_of_range or invalid_parameter_value then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end;
end;
$$;

revoke execute on function app.acting_user(), app.acting_device(), app.act_as(uuid, uuid),
  app.calendar_book(uuid, uuid, uuid, timestamptz, int, int, uuid, text, text, text),
  app.calendar_set_status(uuid, uuid, uuid, public.booking_status),
  app.calendar_block(uuid, uuid[], timestamptz, timestamptz, text, text, boolean),
  app.find_member(text) from public, anon, authenticated;
revoke execute on function public.device_calendar(text, uuid, timestamptz, int),
  public.device_calendar_action(text, uuid, text, text, jsonb) from public, authenticated;
grant execute on function public.device_calendar(text, uuid, timestamptz, int),
  public.device_calendar_action(text, uuid, text, text, jsonb) to anon;
