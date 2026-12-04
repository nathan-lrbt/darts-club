-- Staff-device enrollment and the signed device path (task 4.9).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"1990-07-14","terms_version":"t","privacy_version":"p"}', now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
create function tests.login(uid uuid, p_aal text default 'aal2')
returns uuid language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
  return sid;
end $$;
create function tests.fresh_auth() returns void language sql security definer set search_path = '' as $$
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  select gen_random_uuid(), (current_setting('request.jwt.claims', true)::jsonb ->> 'session_id')::uuid, now(), now(), m
  from unnest(array['password', 'totp']) m
$$;
-- Signs the next device call as the back-office server does (optionally with another key
-- or an old timestamp), then acts as the public key.
create function tests.sign(p_fn text, p_cred text, p_staff uuid default null, p_age int default 0,
                           p_key text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ts text := (extract(epoch from now())::bigint - p_age)::text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.headers', jsonb_build_object('x-dartclub-device', 'v1.' || ts || '.' || encode(
    extensions.hmac(concat_ws('|', 'v1', p_fn, app.sha256_hex(p_cred), coalesce(p_staff::text, ''), ts),
                    coalesce(p_key, app.vault_secret('staff_device_hmac_key')), 'sha256'), 'hex'))::text, true);
end $$;
grant usage on schema tests to authenticated, anon;
grant execute on all functions in schema tests to authenticated, anon;

select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('tom@example.test', 'staff') as tom \gset
select tests.create_user('pia@example.test') as pia \gset
update public.profiles set first_name = 'Sam', last_name = 'Rossi' where id = :'sam';
insert into public.staff_pins (user_id, pin_hash) values (:'sam', extensions.crypt('482915', extensions.gen_salt('bf', 4)));

-- ---------------------------------------------------------------------------
-- Enrollment (admins, re-authenticated)
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select throws_ok($$ select public.admin_enroll_staff_device('Bar') $$, '42501', null, 'admin_enroll_staff_device: not for players');
select tests.login(:'sam');
select throws_ok($$ select public.admin_enroll_staff_device('Bar') $$, '42501', null, '... nor staff');
select throws_ok($$ select public.admin_staff_devices() $$, '42501', null, 'admin_staff_devices: staff cannot list devices');
select tests.login(:'ada');
select throws_ok($$ select public.admin_enroll_staff_device('Bar') $$, '42501', 'reauth_required',
  'admins must re-authenticate first');
select tests.fresh_auth();
select throws_ok($$ select public.admin_enroll_staff_device('  ') $$, '22023', 'invalid_name', 'a name is needed');
select public.admin_enroll_staff_device(' Bar tablet ') as enrolled \gset
select ok((:'enrolled'::jsonb ->> 'code') ~ '^[0-9a-f]{64}$', 'a 256-bit pairing code is returned once');
select is((public.admin_staff_devices() -> 0 ->> 'name'), 'Bar tablet', 'the device is listed, name trimmed');
select ok((public.admin_staff_devices() -> 0 ->> 'pairing_expires_at')::timestamptz
          between now() + interval '14 minutes' and now() + interval '16 minutes', '... waiting for pairing, 15 minutes');
set local role postgres;
select ok((select pairing_hash = app.sha256_hex(:'enrolled'::jsonb ->> 'code') and secret_hash is null
           from public.staff_devices where id = (:'enrolled'::jsonb ->> 'id')::uuid), 'only the code''s hash is stored');
select ok(exists (select 1 from audit.entries where event = 'staff_device.enroll' and actor_id = :'ada'
                  and category = 'security'), 'enrollment is a security event');

-- ---------------------------------------------------------------------------
-- Pairing (signed, public key)
-- ---------------------------------------------------------------------------
select :'enrolled'::jsonb ->> 'code' as code \gset
set local role anon;
select set_config('request.headers', '{}', true);
select throws_ok(format('select public.device_pair(%L)', :'code'), '42501', 'device_unauthorized',
  'device_pair: refused without a signature');
select tests.sign('device_pair', :'code', null, 0, 'not-the-key');
set local role anon;
select throws_ok(format('select public.device_pair(%L)', :'code'), '42501', 'device_unauthorized', '... with another key');
select tests.sign('device_pair', :'code', null, 120);
set local role anon;
select throws_ok(format('select public.device_pair(%L)', :'code'), '42501', 'device_unauthorized', '... when older than 60 s');
select tests.sign('device_session', :'code');
set local role anon;
select throws_ok(format('select public.device_pair(%L)', :'code'), '42501', 'device_unauthorized', '... when signed for another function');
select tests.sign('device_pair', :'code' || 'x');
set local role anon;
select throws_ok(format('select public.device_pair(%L)', :'code'), '42501', 'device_unauthorized', '... when signed for another code');
select tests.sign('device_pair', :'code');
set local role anon;
select public.device_pair(:'code') as paired \gset
select ok((:'paired'::jsonb ->> 'secret') ~ '^[0-9a-f]{64}$' and :'paired'::jsonb ->> 'name' = 'Bar tablet',
  'a signed pairing returns the device secret');
select tests.sign('device_pair', :'code');
set local role anon;
select is(public.device_pair(:'code') ->> 'error', 'pairing_invalid', 'a pairing code works once');
select :'paired'::jsonb ->> 'secret' as secret \gset
set local role postgres;
select ok((select secret_hash = app.sha256_hex(:'secret') and pairing_hash is null and paired_at is not null
           from public.staff_devices where id = (:'enrolled'::jsonb ->> 'id')::uuid), 'only the secret''s hash is kept');

-- An expired pairing code.
select tests.login(:'ada');
select tests.fresh_auth();
select public.admin_enroll_staff_device('Spare') ->> 'code' as old_code \gset
set local role postgres;
update public.staff_devices set pairing_expires_at = now() - interval '1 second' where name = 'Spare';
select tests.sign('device_pair', :'old_code');
set local role anon;
select is(public.device_pair(:'old_code') ->> 'error', 'pairing_invalid', 'an expired pairing code is refused');

-- ---------------------------------------------------------------------------
-- The device session (lock screen)
-- ---------------------------------------------------------------------------
select tests.sign('device_session', :'secret');
set local role anon;
select public.device_session(:'secret') as session \gset
select is(:'session'::jsonb -> 'device' ->> 'name', 'Bar tablet', 'device_session: the device');
select ok(:'session'::jsonb -> 'staff' @> jsonb_build_array(jsonb_build_object('id', :'sam', 'name', 'Sam R.'))
          and not jsonb_path_exists(:'session'::jsonb -> 'staff', '$[*] ? (@.id == $id)', jsonb_build_object('id', :'tom')),
  '... and the staff who have a PIN (not the others), first name and initial only');
set local role postgres;
select isnt((select last_seen_at from public.staff_devices where name = 'Bar tablet'), null, '... and records its activity');
select tests.sign('device_session', 'f' || repeat('0', 63));
set local role anon;
select is(public.device_session('f' || repeat('0', 63)) ->> 'error', 'device_unknown', 'an unknown secret');
select set_config('request.headers', '{"x-dartclub-device":"v1.1.abc"}', true);
select throws_ok(format('select public.device_session(%L)', :'secret'), '42501', 'device_unauthorized',
  'a malformed signature');

set local role postgres;
select set_config('request.headers', '', true);
select throws_ok($$ select app.check_device_signature('device_session', 'x', null) $$, '42501', 'device_unauthorized',
  'app.check_device_signature: no header at all');

-- ---------------------------------------------------------------------------
-- The acting staff member is part of the signature
-- ---------------------------------------------------------------------------
set local role postgres;
select tests.sign('device_test', :'secret', :'sam');
set local role postgres;
select is((app.device_caller('device_test', :'secret', :'sam')).problem, null,
  'app.device_caller: a call signed for this staff member');
select is((app.device_caller('device_test', :'secret', :'sam')).device_id,
  (select id from public.staff_devices where name = 'Bar tablet'), '... names the device');
select throws_ok(format('select app.device_caller(%L, %L, %L)', 'device_test', :'secret', :'tom'),
  '42501', 'device_unauthorized', 'a forged acting staff id is rejected');
select throws_ok(format('select app.device_caller(%L, %L, null)', 'device_test', :'secret'),
  '42501', 'device_unauthorized', '... as is dropping it');
select tests.sign('device_test', :'secret', :'pia');
set local role postgres;
select is((app.device_caller('device_test', :'secret', :'pia')).problem, 'not_staff', 'a player cannot act on a device');

-- ---------------------------------------------------------------------------
-- Suspension, re-activation and revocation
-- ---------------------------------------------------------------------------
update public.staff_devices set suspended_at = now() where name = 'Bar tablet';
insert into public.pin_attempts (staff_id, device_id, ok)
select :'sam', id, false from public.staff_devices, generate_series(1, 20) where name = 'Bar tablet';
select tests.sign('device_session', :'secret');
set local role anon;
select is(public.device_session(:'secret') ->> 'error', 'device_suspended', 'a suspended device is refused');
select tests.login(:'sam');
select throws_ok(format('select public.admin_reactivate_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')),
  '42501', null, 'admin_reactivate_staff_device: not for staff');
select tests.login(:'ada');
select throws_ok(format('select public.admin_reactivate_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')),
  '42501', 'reauth_required', '... admins re-authenticate first');
select tests.fresh_auth();
select lives_ok(format('select public.admin_reactivate_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')),
  'an admin re-activates it');
select throws_ok(format('select public.admin_reactivate_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')),
  '22023', 'unknown_device', '... only when suspended');
set local role postgres;
select is((select count(*)::int from public.pin_attempts p join public.staff_devices d on d.id = p.device_id
           where d.name = 'Bar tablet' and not p.ok), 0, '... clearing its failures, so the next one does not suspend it again');
select tests.sign('device_session', :'secret');
set local role anon;
select is(public.device_session(:'secret') ->> 'error', null, '... and it works again');

select tests.login(:'sam');
select throws_ok(format('select public.admin_revoke_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')),
  '42501', null, 'admin_revoke_staff_device: not for staff');
select tests.login(:'ada');
select tests.fresh_auth();
select lives_ok(format('select public.admin_revoke_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')), 'an admin revokes it');
select throws_ok(format('select public.admin_revoke_staff_device(%L)', (:'enrolled'::jsonb ->> 'id')),
  '22023', 'unknown_device', '... once');
select tests.sign('device_session', :'secret');
set local role anon;
select is(public.device_session(:'secret') ->> 'error', 'device_revoked', 'a revoked device is refused');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'staff_device.revoke' and actor_id = :'ada'
                  and device_id = (:'enrolled'::jsonb ->> 'id')::uuid), 'the revocation records the admin and the device');
select ok(exists (select 1 from audit.entries where event = 'staff_device.refused'
                  and after ->> 'reason' = 'device_revoked'), 'using a revoked device is a security event');
select ok(exists (select 1 from audit.entries where event = 'staff_device.reactivate' and actor_id = :'ada'),
  'the re-activation is logged');
select is((select verify from (select app.verify_staff_pin(:'sam', '482915', (:'enrolled'::jsonb ->> 'id')::uuid) verify) v),
  'device_unavailable', 'and PINs no longer work on it');

-- ---------------------------------------------------------------------------
-- Who can call what
-- ---------------------------------------------------------------------------
select tests.login(:'ada');
select throws_ok($$ select public.device_session('x') $$, '42501', null, 'signed-in users cannot call device functions');
set local role anon;
select throws_ok($$ select public.admin_staff_devices() $$, '42501', null, 'the public key cannot call admin functions');
select throws_ok($$ select app.device_caller('x', 'y', null) $$, '42501', null, 'nor the internal checks');

select * from finish();
rollback;
