-- New-device verification storage and rate limiting (task 4.1; design decision 17,
-- "Function rate limits"). verified_sessions was created with the access helpers.

-- ---------------------------------------------------------------------------
-- Trusted devices: a device that completed the email code gets a random
-- 256-bit token (kept in the phone's secure store); only its hash is stored.
-- ---------------------------------------------------------------------------
create table public.trusted_devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  token_hash   bytea not null unique check (octet_length(token_hash) = 32),
  label        text check (char_length(label) <= 80),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '90 days'
);
create index trusted_devices_user_idx on public.trusted_devices (user_id);
alter table public.trusted_devices enable row level security;
revoke all on public.trusted_devices from anon, authenticated;
-- Players can list and remove their trusted devices, never see token hashes.
grant select (id, label, created_at, last_used_at, expires_at) on public.trusted_devices to authenticated;
grant delete on public.trusted_devices to authenticated;

create policy trusted_devices_select_own on public.trusted_devices
  for select to authenticated
  using (user_id = (select auth.uid()) and (select app.session_verified()));

create policy trusted_devices_delete_own on public.trusted_devices
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select app.session_verified()));

-- ---------------------------------------------------------------------------
-- Pending 6-digit email codes, one per session (hash only, 10 minutes, 5 attempts).
-- Written and read only by the verify-device function (service role).
-- ---------------------------------------------------------------------------
create table public.device_codes (
  session_id  uuid primary key references auth.sessions (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  code_hash   bytea not null check (octet_length(code_hash) = 32),
  attempts    int not null default 0 check (attempts between 0 and 5),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '10 minutes'
);
create index device_codes_user_idx on public.device_codes (user_id);
alter table public.device_codes enable row level security;
revoke all on public.device_codes from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Fixed-window rate limits
-- ---------------------------------------------------------------------------
create table public.rate_limits (
  key          text not null check (char_length(key) <= 200),
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- Counts one hit for `p_key` in the current window and returns whether it is allowed.
-- Over the limit, the first rejected hit of the window is written to the audit log
-- as a security event.
--
-- It returns false instead of raising: an exception would roll back the counter and
-- the audit entry with the caller's transaction. Callers return a "rate_limited"
-- result without raising. Keys must not contain personal data (hash IP addresses).
create or replace function app.rate_limit(
  p_key    text,
  p_max    int,
  p_window interval,
  p_now    timestamptz default now())
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  secs double precision := extract(epoch from p_window);
  win timestamptz;
  n int;
begin
  if p_max < 1 or secs <= 0 then
    raise exception 'invalid_rate_limit' using errcode = '22023';
  end if;
  win := to_timestamp(floor(extract(epoch from p_now) / secs) * secs);

  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, win, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning hits into n;

  if n > p_max then
    if n = p_max + 1 then
      perform audit.write('rate_limit.hit', auth.uid(), null, p_key, null,
                          jsonb_build_object('max', p_max, 'window_seconds', secs), 'security');
    end if;
    return false;
  end if;
  return true;
end;
$$;
revoke execute on function app.rate_limit(text, int, interval, timestamptz) from public, anon, authenticated;
grant execute on function app.rate_limit(text, int, interval, timestamptz) to service_role;

-- Housekeeping: drop expired rate-limit windows, codes and device trust.
create or replace function app.purge_expired_security_rows(p_now timestamptz default now())
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.rate_limits where window_start < p_now - interval '1 day';
  delete from public.device_codes where expires_at < p_now;
  delete from public.trusted_devices where expires_at < p_now;
$$;
revoke execute on function app.purge_expired_security_rows(timestamptz) from public, anon, authenticated;

select cron.schedule('purge-expired-security-rows', '37 * * * *', 'select app.purge_expired_security_rows()');
