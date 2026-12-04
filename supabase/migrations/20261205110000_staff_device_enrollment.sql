-- Staff-device enrollment and the signed device path (task 4.9; account-security spec
-- "Enrolled staff devices"; design decision 18).
--
-- Pairing: an admin (aal2, re-authenticated) adds a device and gets a single-use pairing
-- code, valid 15 minutes, shown as a link and QR code. Opening it on the tablet calls
-- device_pair, which creates the device's long-lived secret; the back-office server puts
-- it straight into an HttpOnly cookie on /device. Only hashes are stored.
--
-- Calls: bar tablets have no Supabase sign-in. The back-office server calls the device_*
-- functions with the public key, signing each call with the HMAC key in Vault
-- (staff_device_hmac_key, also set on the server as STAFF_DEVICE_HMAC_KEY). The signature
-- covers the function, the device credential, the acting staff member and the time, so a
-- browser cannot call these functions or name another staff member.

alter table public.staff_devices
  alter column secret_hash drop not null,
  add column pairing_hash       text unique,
  add column pairing_expires_at timestamptz,
  add column paired_at          timestamptz;

-- The shared signing key, generated here once. Copy it to the back-office server's
-- STAFF_DEVICE_HMAC_KEY (docs/security/staff-devices.md).
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'staff_device_hmac_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'staff_device_hmac_key',
                                'HMAC key shared with the back-office server (STAFF_DEVICE_HMAC_KEY) for staff-device calls');
  end if;
end;
$$;

create or replace function app.sha256_hex(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p, 'sha256'), 'hex')
$$;

-- Checks the x-dartclub-device header: v1.<unix time>.<hex HMAC-SHA256 of
-- "v1|<function>|<sha256 of the credential>|<staff id or empty>|<unix time>">, at most
-- 60 seconds old. Raises device_unauthorized otherwise.
create or replace function app.check_device_signature(p_function text, p_credential text, p_staff uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  header text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-dartclub-device';
  parts text[] := string_to_array(header, '.');
begin
  if p_credential is null or header is null or cardinality(parts) <> 3 or parts[1] <> 'v1'
     or parts[2] !~ '^\d{1,12}$' or parts[3] !~ '^[0-9a-f]{64}$'
     or abs(extract(epoch from now()) - parts[2]::bigint) > 60
     or parts[3] <> encode(extensions.hmac(
          concat_ws('|', 'v1', p_function, app.sha256_hex(p_credential), coalesce(p_staff::text, ''), parts[2]),
          app.vault_secret('staff_device_hmac_key'), 'sha256'), 'hex') then
    raise exception 'device_unauthorized' using errcode = '42501';
  end if;
end;
$$;

-- The device behind a signed call. problem is null for an enrolled, paired device that
-- is neither revoked nor suspended (and, with p_staff, an active staff member or admin);
-- otherwise device_unknown, device_revoked, device_suspended or not_staff. Using a
-- revoked or suspended device is a security event (alerts: task 4.11), so callers
-- return the problem instead of raising.
create or replace function app.device_caller(p_function text, p_secret text, p_staff uuid,
                                             out device_id uuid, out problem text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  device public.staff_devices;
begin
  perform app.check_device_signature(p_function, p_secret, p_staff);
  select * into device from public.staff_devices where secret_hash = app.sha256_hex(p_secret);
  if not found then
    problem := 'device_unknown';
    return;
  end if;
  device_id := device.id;
  if device.revoked_at is not null or device.suspended_at is not null then
    problem := case when device.revoked_at is not null then 'device_revoked' else 'device_suspended' end;
    perform audit.write('staff_device.refused', null, device.id, 'staff_devices:' || device.id, null,
                        jsonb_build_object('reason', problem, 'function', p_function), 'security');
    return;
  end if;
  if p_staff is not null and not exists (
       select 1 from public.profiles where id = p_staff and role in ('staff', 'admin') and status = 'active') then
    problem := 'not_staff';
    return;
  end if;
  update public.staff_devices set last_seen_at = now() where id = device.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Device functions (signed, public key)
-- ---------------------------------------------------------------------------

-- Exchanges a pairing code for the device secret, once. The server stores the secret in
-- the device cookie; it is never shown.
create or replace function public.device_pair(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  device public.staff_devices;
  secret text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  perform app.check_device_signature('device_pair', p_code, null);
  select * into device from public.staff_devices
  where pairing_hash = app.sha256_hex(p_code) and pairing_expires_at > now()
    and revoked_at is null and secret_hash is null
  for update;
  if not found then
    return jsonb_build_object('error', 'pairing_invalid');
  end if;
  update public.staff_devices
  set secret_hash = app.sha256_hex(secret), pairing_hash = null, pairing_expires_at = null,
      paired_at = now(), last_seen_at = now()
  where id = device.id;
  perform audit.write('staff_device.paired', null, device.id, 'staff_devices:' || device.id, null, null, 'security');
  return jsonb_build_object('secret', secret, 'name', device.name);
end;
$$;

-- The device and the staff members who can unlock it (those with a PIN), for the lock
-- screen. Names only: first name and last initial.
create or replace function public.device_session(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller record;
begin
  select * into caller from app.device_caller('device_session', p_secret, null);
  if caller.problem is not null then
    return jsonb_build_object('error', caller.problem);
  end if;
  return jsonb_build_object(
    'device', (select jsonb_build_object('id', d.id, 'name', d.name)
               from public.staff_devices d where d.id = caller.device_id),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object(
                       'id', p.id, 'name', p.first_name || ' ' || left(p.last_name, 1) || '.')
                     order by p.first_name, p.last_name), '[]'::jsonb)
              from public.profiles p join public.staff_pins s on s.user_id = p.id
              where p.role in ('staff', 'admin') and p.status = 'active'));
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin functions (aal2; changes need the 5-minute re-authentication)
-- ---------------------------------------------------------------------------

create or replace function public.admin_staff_devices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'name', name, 'created_at', created_at, 'paired_at', paired_at,
            'pairing_expires_at', pairing_expires_at, 'last_seen_at', last_seen_at,
            'suspended_at', suspended_at, 'revoked_at', revoked_at)
          order by created_at desc), '[]'::jsonb)
          from public.staff_devices);
end;
$$;

-- Adds a device and returns its single-use pairing code (valid 15 minutes), once.
create or replace function public.admin_enroll_staff_device(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  code text := encode(extensions.gen_random_bytes(32), 'hex');
  new_id uuid;
  expires timestamptz := now() + interval '15 minutes';
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  if p_name is null or char_length(btrim(p_name)) not between 1 and 40 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  insert into public.staff_devices (name, pairing_hash, pairing_expires_at, created_by)
  values (btrim(p_name), app.sha256_hex(code), expires, auth.uid())
  returning id into new_id;
  perform audit.write('staff_device.enroll', auth.uid(), new_id, 'staff_devices:' || new_id, null,
                      jsonb_build_object('name', btrim(p_name)), 'security');
  return jsonb_build_object('id', new_id, 'code', code, 'expires_at', expires);
end;
$$;

create or replace function public.admin_revoke_staff_device(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  update public.staff_devices
  set revoked_at = now(), pairing_hash = null, pairing_expires_at = null
  where id = p_id and revoked_at is null;
  if not found then
    raise exception 'unknown_device' using errcode = '22023';
  end if;
  perform audit.write('staff_device.revoke', auth.uid(), p_id, 'staff_devices:' || p_id, null, null, 'security');
end;
$$;

-- Lifts a suspension after too many wrong PINs. The device's failures so far are
-- cleared so it does not suspend again at the next one; the audit log keeps them.
create or replace function public.admin_reactivate_staff_device(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  update public.staff_devices set suspended_at = null
  where id = p_id and suspended_at is not null and revoked_at is null;
  if not found then
    raise exception 'unknown_device' using errcode = '22023';
  end if;
  delete from public.pin_attempts where device_id = p_id and not ok;
  perform audit.write('staff_device.reactivate', auth.uid(), p_id, 'staff_devices:' || p_id, null, null, 'security');
end;
$$;

revoke execute on function app.sha256_hex(text), app.check_device_signature(text, text, uuid),
  app.device_caller(text, text, uuid) from public, anon, authenticated;
revoke execute on function public.device_pair(text), public.device_session(text) from public, authenticated;
grant execute on function public.device_pair(text), public.device_session(text) to anon;
revoke execute on function public.admin_staff_devices(), public.admin_enroll_staff_device(text),
  public.admin_revoke_staff_device(uuid), public.admin_reactivate_staff_device(uuid) from public, anon;
grant execute on function public.admin_staff_devices(), public.admin_enroll_staff_device(text),
  public.admin_revoke_staff_device(uuid), public.admin_reactivate_staff_device(uuid) to authenticated;
