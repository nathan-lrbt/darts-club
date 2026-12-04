-- Staff PINs and their lockout (task 4.8; account-security spec, design decision 18).
--
-- Each staff or admin member sets a personal 6-digit PIN from their own session at
-- aal2, after the 5-minute re-authentication. Only a bcrypt hash is kept. On a shared
-- staff device (task 4.9), the server checks a PIN through app.verify_staff_pin:
-- 5 wrong PINs lock that member's PIN for 15 minutes, and 20 wrong PINs on one device
-- within an hour suspend the device until an admin re-activates it. Each lockout is a
-- security event in the audit log; task 4.11 turns them into alerts to the admins.

create table public.staff_pins (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  pin_hash     text not null,
  set_at       timestamptz not null default now(),
  failed_count int not null default 0 check (failed_count >= 0),
  locked_until timestamptz
);
-- Hashes are never readable through the API, not even by their owner.
alter table public.staff_pins enable row level security;
revoke all on public.staff_pins from anon, authenticated;

-- Shared staff devices. Enrollment, the device cookie and re-activation come with
-- task 4.9; the table is here because a PIN check must know whether its device is
-- suspended, and suspends it.
create table public.staff_devices (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 1 and 40),
  secret_hash  text not null unique,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz,
  suspended_at timestamptz,
  revoked_at   timestamptz
);
alter table public.staff_devices enable row level security;
revoke all on public.staff_devices from anon, authenticated;

create table public.pin_attempts (
  id        bigint generated always as identity primary key,
  staff_id  uuid not null references public.profiles (id) on delete cascade,
  device_id uuid references public.staff_devices (id) on delete cascade,
  ok        boolean not null,
  at        timestamptz not null default now()
);
create index pin_attempts_device_idx on public.pin_attempts (device_id, at) where not ok;
alter table public.pin_attempts enable row level security;
revoke all on public.pin_attempts from anon, authenticated;

-- Trivial PINs: one repeated digit, runs up or down, a repeated pair or triple, and a
-- few common choices.
create or replace function app.is_trivial_pin(p_pin text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_pin ~ '^(\d)\1{5}$'
      or '0123456789012' like '%' || p_pin || '%'
      or '9876543210987' like '%' || p_pin || '%'
      or p_pin ~ '^(\d\d)\1\1$'
      or p_pin ~ '^(\d\d\d)\1$'
      or p_pin in ('112233', '121212', '696969', '131313', '001122', '102030', '147258', '159753')
$$;

-- Sets the caller's own PIN. Staff and admins only, at aal2, re-authenticated within
-- 5 minutes. A new PIN clears a lock.
create or replace function public.set_my_pin(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  birth date;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  perform app.require_recent_auth();
  if p_pin is null or p_pin !~ '^\d{6}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_pin');
  end if;
  select birthdate into birth from public.profiles where id = auth.uid();
  if app.is_trivial_pin(p_pin)
     or p_pin in (to_char(birth, 'DDMMYY'), to_char(birth, 'YYMMDD'), to_char(birth, 'MMDDYY')) then
    return jsonb_build_object('ok', false, 'error', 'trivial_pin');
  end if;
  insert into public.staff_pins (user_id, pin_hash)
  values (auth.uid(), extensions.crypt(p_pin, extensions.gen_salt('bf', 12)))
  on conflict (user_id) do update
    set pin_hash = excluded.pin_hash, set_at = now(), failed_count = 0, locked_until = null;
  perform audit.write('pin.set', auth.uid(), null, 'profiles:' || auth.uid(), null, null, 'security');
  return jsonb_build_object('ok', true);
end;
$$;

-- Whether the caller has a PIN, for the security page. Never returns the hash.
create or replace function public.my_pin_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'has_pin', p.user_id is not null,
    'set_at', p.set_at,
    'locked_until', case when p.locked_until > now() then p.locked_until end)
  from (select auth.uid() as uid) me
  left join public.staff_pins p on p.user_id = me.uid
  where app.is_staff()
$$;

-- Checks a staff member's PIN on a device. Called only from the trusted server path
-- of staff devices (task 4.9), never by browsers. Returns ok, wrong, locked, no_pin,
-- not_staff, device_unavailable or device_suspended. It returns instead of raising,
-- so failed attempts and lockouts are kept.
create or replace function app.verify_staff_pin(p_staff uuid, p_pin text, p_device uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  pin public.staff_pins;
  device public.staff_devices;
  member_failed int;
  device_failed int;
begin
  select * into device from public.staff_devices where id = p_device for update;
  if not found or device.revoked_at is not null then
    return 'device_unavailable';
  end if;
  if device.suspended_at is not null then
    return 'device_suspended';
  end if;
  if not exists (select 1 from public.profiles
                 where id = p_staff and role in ('staff', 'admin') and status = 'active') then
    return 'not_staff';
  end if;
  select * into pin from public.staff_pins where user_id = p_staff for update;
  if not found then
    return 'no_pin';
  end if;
  if pin.locked_until > now() then
    return 'locked';
  end if;

  if p_pin ~ '^\d{6}$' and extensions.crypt(p_pin, pin.pin_hash) = pin.pin_hash then
    update public.staff_pins set failed_count = 0, locked_until = null where user_id = p_staff;
    insert into public.pin_attempts (staff_id, device_id, ok) values (p_staff, p_device, true);
    update public.staff_devices set last_seen_at = now() where id = p_device;
    return 'ok';
  end if;

  insert into public.pin_attempts (staff_id, device_id, ok) values (p_staff, p_device, false);
  member_failed := case when pin.locked_until is not null then 1 else pin.failed_count + 1 end;
  perform audit.write('pin.failed', p_staff, p_device, 'profiles:' || p_staff, null,
                      jsonb_build_object('failed', member_failed), 'security');
  if member_failed >= 5 then
    update public.staff_pins set failed_count = 0, locked_until = now() + interval '15 minutes'
    where user_id = p_staff;
    perform audit.write('pin.locked', p_staff, p_device, 'profiles:' || p_staff, null,
                        jsonb_build_object('until', now() + interval '15 minutes'), 'security');
  else
    update public.staff_pins set failed_count = member_failed, locked_until = null where user_id = p_staff;
  end if;

  select count(*) into device_failed from public.pin_attempts
  where device_id = p_device and not ok and at > now() - interval '1 hour';
  if device_failed >= 20 then
    update public.staff_devices set suspended_at = now() where id = p_device;
    perform audit.write('staff_device.suspended', null, p_device, 'staff_devices:' || p_device, null,
                        jsonb_build_object('failed_last_hour', device_failed), 'security');
    return 'device_suspended';
  end if;
  return case when member_failed >= 5 then 'locked' else 'wrong' end;
end;
$$;

revoke execute on function app.is_trivial_pin(text), app.verify_staff_pin(uuid, text, uuid)
  from public, anon, authenticated;
revoke execute on function public.set_my_pin(text), public.my_pin_status() from public, anon;
grant execute on function public.set_my_pin(text), public.my_pin_status() to authenticated;
