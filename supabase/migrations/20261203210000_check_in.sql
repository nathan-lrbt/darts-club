-- Venue check-in (task 6.1; venue-check-in spec; design decision 5).
--
-- The bar display shows dcv1.<window>.<signature>, where window = epoch / rotation
-- interval; a code is accepted in its own window and the next one (grace period).
-- Booking arrival is added to check_in with the bookings tables (task 10.x).

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'venue_checkin_hmac_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'venue_checkin_hmac_key',
                                'HMAC key for the rotating venue check-in code (rotate: see SECURITY.md)');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Display devices (the bar screen), registered by an admin
-- ---------------------------------------------------------------------------
create table public.display_devices (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 1 and 60),
  key_hash     bytea not null unique check (octet_length(key_hash) = 32),
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at   timestamptz
);
alter table public.display_devices enable row level security;
revoke all on public.display_devices from anon, authenticated;
grant select (id, name, created_at, last_seen_at, revoked_at) on public.display_devices to authenticated;

create policy display_devices_select_admin on public.display_devices
  for select to authenticated
  using ((select app.is_admin()));

create trigger display_devices_audit after insert or update or delete on public.display_devices
  for each row execute function app.audit_config_change();

-- Registers a display and returns its key once (only the hash is stored).
create or replace function public.admin_register_display_device(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  device_key text := encode(extensions.gen_random_bytes(32), 'hex');
  new_id uuid;
begin
  perform app.require_admin();
  insert into public.display_devices (name, key_hash, created_by)
  values (p_name, extensions.digest(device_key, 'sha256'), auth.uid())
  returning id into new_id;
  return jsonb_build_object('id', new_id, 'device_key', device_key);
end;
$$;

create or replace function public.admin_revoke_display_device(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  update public.display_devices set revoked_at = now() where id = p_id and revoked_at is null;
  if not found then
    raise exception 'unknown_device' using errcode = '22023';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Venue token
-- ---------------------------------------------------------------------------
create or replace function app.checkin_window(p_ts timestamptz default now())
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select floor(extract(epoch from p_ts) / coalesce(app.setting_int('checkin.qr_rotation_seconds'), 60))::bigint
$$;

create or replace function app.sign_checkin_token(p_window bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select 'dcv1.' || p_window || '.'
         || app.base64url(extensions.hmac('dcv1.' || p_window, app.vault_secret('venue_checkin_hmac_key'), 'sha256'))
$$;
revoke execute on function app.checkin_window(timestamptz), app.sign_checkin_token(bigint) from public, anon, authenticated;

-- Called by the registered display (not signed in) every rotation interval.
create or replace function public.get_checkin_token(p_device_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  device public.display_devices;
  rotation int := coalesce(app.setting_int('checkin.qr_rotation_seconds'), 60);
  win bigint := app.checkin_window();
begin
  select * into device from public.display_devices
  where key_hash = extensions.digest(coalesce(p_device_key, ''), 'sha256');
  if not found or device.revoked_at is not null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  update public.display_devices set last_seen_at = now() where id = device.id;
  return jsonb_build_object(
    'token', app.sign_checkin_token(win),
    'expires_at', to_timestamp((win + 1) * rotation),
    'rotation_seconds', rotation);
end;
$$;

-- ---------------------------------------------------------------------------
-- Visits
-- ---------------------------------------------------------------------------
create table public.visits (
  id            uuid primary key default gen_random_uuid(),
  player_id     uuid not null references public.profiles (id) on delete cascade,
  visit_day     date not null,
  checked_in_at timestamptz not null default now(),
  method        text not null check (method in ('self', 'staff')),
  staff_id      uuid references public.profiles (id) on delete set null,
  check ((method = 'staff') = (staff_id is not null))
);
create index visits_player_day_idx on public.visits (player_id, visit_day);
create index visits_day_idx on public.visits (visit_day);
alter table public.visits enable row level security;
revoke all on public.visits from anon, authenticated;
grant select on public.visits to authenticated;

create policy visits_select_own on public.visits
  for select to authenticated
  using (player_id = (select auth.uid()) and (select app.session_verified()));
create policy visits_select_staff on public.visits
  for select to authenticated
  using ((select app.is_staff()));

-- Whether a player is checked in on a visit day (used by games, claims, witnesses).
create or replace function app.is_checked_in(p_player uuid, p_day date default app.visit_day())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.visits where player_id = p_player and visit_day = p_day) $$;
revoke execute on function app.is_checked_in(uuid, date) from public, anon, authenticated;

-- Records a visit unless the day's count is reached. Shared by self and staff check-in.
create or replace function app.record_visit(p_player uuid, p_method text, p_staff uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  day date := app.visit_day();
  per_day int := coalesce(app.setting_int('visits.per_day'), 1);
  existing int;
begin
  if not app.is_open() then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;
  if not exists (select 1 from public.profiles where id = p_player and status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- Serialize per player so two simultaneous scans cannot both count.
  perform pg_advisory_xact_lock(hashtext('visit:' || p_player));
  select count(*) into existing from public.visits where player_id = p_player and visit_day = day;
  if existing >= per_day then
    return jsonb_build_object('ok', true, 'status', 'already_checked_in', 'visit_day', day);
  end if;
  insert into public.visits (player_id, visit_day, method, staff_id) values (p_player, day, p_method, p_staff);
  return jsonb_build_object('ok', true, 'status', 'checked_in', 'visit_day', day);
end;
$$;
revoke execute on function app.record_visit(uuid, text, uuid) from public, anon, authenticated;

-- Player self check-in by scanning the bar display.
create or replace function public.check_in(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  win bigint;
  current_win bigint := app.checkin_window();
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not app.rate_limit('check_in:' || auth.uid(), 10, interval '1 minute') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  if p_token is null or p_token !~ '^dcv1\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  win := split_part(p_token, '.', 2)::bigint;
  if app.sign_checkin_token(win) <> p_token then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- Current window, or the previous one as a grace period.
  if win not in (current_win, current_win - 1) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  return app.record_visit(auth.uid(), 'self', null);
end;
$$;

-- Staff fallback: check a player in by scanning their personal QR code.
create or replace function public.staff_check_in(p_player_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  return app.record_visit((who ->> 'player_id')::uuid, 'staff', auth.uid());
end;
$$;

revoke execute on function
  public.admin_register_display_device(text), public.admin_revoke_display_device(uuid),
  public.check_in(text), public.staff_check_in(text)
  from public, anon;
grant execute on function
  public.admin_register_display_device(text), public.admin_revoke_display_device(uuid),
  public.check_in(text), public.staff_check_in(text)
  to authenticated;
-- The display page is not signed in: it proves itself with its device key.
revoke execute on function public.get_checkin_token(text) from public;
grant execute on function public.get_checkin_token(text) to anon, authenticated;
