-- Venue configuration: resources, opening hours, exceptions and typed settings
-- (task 5.1; venue-configuration spec). Admins change them only through the
-- admin_* RPCs below; every change, by any path, is audited by trigger.

-- ---------------------------------------------------------------------------
-- Audit trigger shared by the configuration tables
-- ---------------------------------------------------------------------------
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
  perform audit.write(tg_table_name || '.' || lower(tg_op), auth.uid(), null,
                      tg_table_name || ':' || pk, row_old, row_new, 'business');
  return null;
end;
$$;
revoke execute on function app.audit_config_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Resources
-- ---------------------------------------------------------------------------
create type public.resource_type as enum ('electronic_lane', 'traditional_lane', 'table');

create table public.resources (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 1 and 40),
  type          public.resource_type not null,
  min_capacity  int not null check (min_capacity >= 1),
  max_capacity  int not null check (max_capacity <= 40),
  active        boolean not null default true,
  display_order int not null default 0,
  -- Address-independent code printed on the lane's QR sticker / NFC tag.
  code          text not null unique default encode(extensions.gen_random_bytes(6), 'hex')
                check (code ~ '^[a-z0-9]{8,24}$'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (min_capacity <= max_capacity),
  unique (type, name)
);
alter table public.resources enable row level security;
revoke all on public.resources from anon, authenticated;
grant select on public.resources to authenticated;

create policy resources_select_active on public.resources
  for select to authenticated
  using (active and (select app.session_verified()));
create policy resources_select_staff on public.resources
  for select to authenticated
  using ((select app.is_staff()));

create trigger resources_touch_updated_at before update on public.resources
  for each row execute function app.touch_updated_at();
create trigger resources_audit after insert or update or delete on public.resources
  for each row execute function app.audit_config_change();

-- ---------------------------------------------------------------------------
-- Opening hours (Europe/Zurich wall time; closes <= opens means after midnight)
-- ---------------------------------------------------------------------------
create table public.opening_hours (
  id      uuid primary key default gen_random_uuid(),
  weekday smallint not null check (weekday between 1 and 7), -- ISO: 1 = Monday
  opens   time not null,
  closes  time not null,
  check (opens <> closes)
);
create index opening_hours_weekday_idx on public.opening_hours (weekday, opens);

create table public.opening_exceptions (
  id     uuid primary key default gen_random_uuid(),
  day    date not null,
  closed boolean not null default false,
  opens  time,
  closes time,
  note   jsonb check (note is null or app.is_localized(note)),
  check ((closed and opens is null and closes is null)
         or (not closed and opens is not null and closes is not null and opens <> closes))
);
create index opening_exceptions_day_idx on public.opening_exceptions (day);
create unique index opening_exceptions_closed_once on public.opening_exceptions (day) where closed;

alter table public.opening_hours enable row level security;
alter table public.opening_exceptions enable row level security;
revoke all on public.opening_hours, public.opening_exceptions from anon, authenticated;
grant select on public.opening_hours, public.opening_exceptions to authenticated;

create policy opening_hours_select on public.opening_hours
  for select to authenticated
  using ((select app.session_verified()) or (select app.is_staff()));
create policy opening_exceptions_select on public.opening_exceptions
  for select to authenticated
  using ((select app.session_verified()) or (select app.is_staff()));

create trigger opening_hours_audit after insert or update or delete on public.opening_hours
  for each row execute function app.audit_config_change();
create trigger opening_exceptions_audit after insert or update or delete on public.opening_exceptions
  for each row execute function app.audit_config_change();

-- ---------------------------------------------------------------------------
-- Typed settings
-- ---------------------------------------------------------------------------
-- Value kinds:
--   integer         42                        within [min_value, max_value]
--   integer_list    [60, 90, 120]             non-empty, distinct, each within bounds
--   chf             40                        >= min_value, <= max_value, at most 2 decimals
--   chf_rate        {"chf": 1, "minutes": 5}  price per person per N minutes
--   chf_by_minutes  {"60": 35, "90": 45}      price per duration in minutes
create or replace function app.is_chf(v jsonb, lo numeric, hi numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(v) = 'number'
     and (v::text)::numeric between lo and hi
     and round((v::text)::numeric, 2) = (v::text)::numeric
$$;

create or replace function app.setting_value_valid(kind text, v jsonb, lo numeric, hi numeric)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  n numeric;
  item jsonb;
  k text;
begin
  if v is null then
    return false;
  end if;
  case kind
    when 'integer' then
      if jsonb_typeof(v) <> 'number' then return false; end if;
      n := (v::text)::numeric;
      return n = trunc(n) and n between lo and hi;
    when 'integer_list' then
      if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 then return false; end if;
      for item in select * from jsonb_array_elements(v) loop
        if not app.setting_value_valid('integer', item, lo, hi) then return false; end if;
      end loop;
      return (select count(distinct x) = count(*) from jsonb_array_elements(v) x);
    when 'chf' then
      return app.is_chf(v, lo, hi);
    when 'chf_rate' then
      return jsonb_typeof(v) = 'object'
         and (select count(*) = 2 from jsonb_object_keys(v))
         and app.is_chf(v -> 'chf', lo, hi)
         and app.setting_value_valid('integer', v -> 'minutes', 1, 240);
    when 'chf_by_minutes' then
      if jsonb_typeof(v) <> 'object' or v = '{}'::jsonb then return false; end if;
      for k in select * from jsonb_object_keys(v) loop
        if k !~ '^[1-9][0-9]{0,2}$' or not app.is_chf(v -> k, lo, hi) then return false; end if;
      end loop;
      return true;
    else
      return false;
  end case;
end;
$$;

create table public.settings (
  key        text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  kind       text not null check (kind in ('integer', 'integer_list', 'chf', 'chf_rate', 'chf_by_minutes')),
  value      jsonb not null,
  min_value  numeric not null,
  max_value  numeric not null,
  is_public  boolean not null default false, -- readable by players
  updated_at timestamptz not null default now(),
  check (min_value <= max_value),
  constraint settings_value_valid check (app.setting_value_valid(kind, value, min_value, max_value))
);
alter table public.settings enable row level security;
revoke all on public.settings from anon, authenticated;
grant select on public.settings to authenticated;

create policy settings_select_public on public.settings
  for select to authenticated
  using (is_public and (select app.session_verified()));
create policy settings_select_staff on public.settings
  for select to authenticated
  using ((select app.is_staff()));

create trigger settings_touch_updated_at before update on public.settings
  for each row execute function app.touch_updated_at();
create trigger settings_audit after insert or update or delete on public.settings
  for each row execute function app.audit_config_change('key');

-- Read helpers for server-side code (bypass RLS; settings are not secret to the server).
create or replace function app.setting(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select value from public.settings where key = p_key $$;

create or replace function app.setting_int(p_key text)
returns int
language sql
stable
security definer
set search_path = ''
as $$ select (value::text)::int from public.settings where key = p_key and kind = 'integer' $$;

revoke execute on function app.setting(text), app.setting_int(text) from public, anon, authenticated;
grant execute on function app.setting(text), app.setting_int(text) to service_role, supabase_auth_admin;

-- Defaults (venue-configuration spec, "Default values").
insert into public.settings (key, kind, value, min_value, max_value, is_public) values
  ('booking.slot_minutes',               'integer',        '30',                       5,   240, true),
  ('booking.durations_minutes',          'integer_list',   '[60, 90, 120]',            15,  480, true),
  ('booking.horizon_days',               'integer',        '30',                       1,   365, true),
  ('booking.min_notice_minutes',         'integer',        '60',                       0,   10080, true),
  ('booking.free_cancel_minutes',        'integer',        '120',                      0,   10080, true),
  ('booking.max_active_per_player',      'integer',        '3',                        1,   50, true),
  ('booking.no_show_grace_minutes',      'integer',        '15',                       0,   120, false),
  ('booking.no_show_threshold',          'integer',        '3',                        1,   50, false),
  ('booking.no_show_window_days',        'integer',        '90',                       1,   365, false),
  ('booking.restriction_days',           'integer',        '30',                       1,   365, false),
  ('accounts.min_age',                   'integer',        '16',                       13,  99, true),
  ('alcohol.min_age_fermented',          'integer',        '16',                       16,  99, true),
  ('alcohol.min_age_distilled',          'integer',        '18',                       18,  99, true),
  ('checkin.qr_rotation_seconds',        'integer',        '60',                       15,  600, false),
  ('player_qr.validity_seconds',         'integer',        '120',                      30,  600, false),
  ('visits.per_day',                     'integer',        '1',                        1,   10, false),
  ('loyalty.objectives_to_unlock',       'integer',        '10',                       1,   100, true),
  ('loyalty.self_declared_per_day',      'integer',        '3',                        0,   50, false),
  ('notifications.reminder_lead_minutes','integer',        '180',                      15,  2880, true),
  ('prices.electronic_lane',             'chf_rate',       '{"chf": 1, "minutes": 5}', 0,   1000, true),
  ('prices.traditional_lane',            'chf_by_minutes', '{"60": 35, "90": 45, "120": 55}', 0, 1000, true),
  ('tournaments.default_fee',            'chf',            '40',                       0,   1000, true);

-- ---------------------------------------------------------------------------
-- Admin RPCs (admin at aal2 only; staff devices have no admin session)
-- ---------------------------------------------------------------------------
create or replace function app.require_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not app.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.admin_update_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.settings;
begin
  perform app.require_admin();
  select * into s from public.settings where key = p_key for update;
  if not found then
    raise exception 'unknown_setting' using errcode = '22023';
  end if;
  if not app.setting_value_valid(s.kind, p_value, s.min_value, s.max_value) then
    raise exception 'invalid_setting_value'
      using errcode = '22023',
            detail = format('%s expects %s between %s and %s', p_key, s.kind, s.min_value, s.max_value);
  end if;
  update public.settings set value = p_value where key = p_key;
  return p_value;
end;
$$;

create or replace function public.admin_upsert_resource(
  p_id            uuid,
  p_name          text,
  p_type          public.resource_type,
  p_min_capacity  int,
  p_max_capacity  int,
  p_active        boolean default true,
  p_display_order int default 0)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  rid uuid;
begin
  perform app.require_admin();
  if p_id is null then
    insert into public.resources (name, type, min_capacity, max_capacity, active, display_order)
    values (p_name, p_type, p_min_capacity, p_max_capacity, p_active, p_display_order)
    returning id into rid;
  else
    update public.resources
    set name = p_name, type = p_type, min_capacity = p_min_capacity, max_capacity = p_max_capacity,
        active = p_active, display_order = p_display_order
    where id = p_id
    returning id into rid;
    if rid is null then
      raise exception 'unknown_resource' using errcode = '22023';
    end if;
  end if;
  return rid;
end;
$$;

-- Replaces a weekday's ranges: p_ranges = [{"opens":"17:00","closes":"02:00"}, ...] ([] = closed).
create or replace function public.admin_set_opening_hours(p_weekday smallint, p_ranges jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  if jsonb_typeof(p_ranges) <> 'array' then
    raise exception 'invalid_ranges' using errcode = '22023';
  end if;
  delete from public.opening_hours where weekday = p_weekday;
  insert into public.opening_hours (weekday, opens, closes)
  select p_weekday, (r ->> 'opens')::time, (r ->> 'closes')::time
  from jsonb_array_elements(p_ranges) r;
end;
$$;

-- Replaces a date's exception: closed all day, or special ranges.
create or replace function public.admin_set_opening_exception(
  p_day date, p_closed boolean, p_ranges jsonb default '[]', p_note jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  delete from public.opening_exceptions where day = p_day;
  if p_closed then
    insert into public.opening_exceptions (day, closed, note) values (p_day, true, p_note);
  else
    if jsonb_typeof(p_ranges) <> 'array' or jsonb_array_length(p_ranges) = 0 then
      raise exception 'invalid_ranges' using errcode = '22023';
    end if;
    insert into public.opening_exceptions (day, closed, opens, closes, note)
    select p_day, false, (r ->> 'opens')::time, (r ->> 'closes')::time, p_note
    from jsonb_array_elements(p_ranges) r;
  end if;
end;
$$;

create or replace function public.admin_clear_opening_exception(p_day date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  delete from public.opening_exceptions where day = p_day;
end;
$$;

revoke execute on function
  app.require_admin(),
  public.admin_update_setting(text, jsonb),
  public.admin_upsert_resource(uuid, text, public.resource_type, int, int, boolean, int),
  public.admin_set_opening_hours(smallint, jsonb),
  public.admin_set_opening_exception(date, boolean, jsonb, jsonb),
  public.admin_clear_opening_exception(date)
  from public, anon;
grant execute on function
  app.require_admin(),
  public.admin_update_setting(text, jsonb),
  public.admin_upsert_resource(uuid, text, public.resource_type, int, int, boolean, int),
  public.admin_set_opening_hours(smallint, jsonb),
  public.admin_set_opening_exception(date, boolean, jsonb, jsonb),
  public.admin_clear_opening_exception(date)
  to authenticated;
