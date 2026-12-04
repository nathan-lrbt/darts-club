-- Unlocking a staff tablet with a PIN, and the player card on it (task 4.10).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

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

select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('tom@example.test', 'staff') as tom \gset
select tests.create_user('pia@example.test') as pia \gset
update public.profiles set nickname = 'pia_d' where id = :'pia';
insert into public.staff_pins (user_id, pin_hash) values (:'sam', extensions.crypt('482915', extensions.gen_salt('bf', 4)));
\set secret 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
insert into public.staff_devices (name, secret_hash, paired_at) values ('Bar tablet', app.sha256_hex(:'secret'), now())
returning id as device \gset
select app.sign_player_token(:'pia', extract(epoch from now())::bigint) as token \gset

-- ---------------------------------------------------------------------------
-- device_unlock
-- ---------------------------------------------------------------------------
select tests.sign('device_unlock', :'secret', :'sam');
set local role anon;
select is(public.device_unlock(:'secret', :'sam', '482915'), '{"ok": true}'::jsonb, 'device_unlock: the right PIN');
select tests.sign('device_unlock', :'secret', :'sam');
set local role anon;
select is(public.device_unlock(:'secret', :'sam', '000001'), '{"error": "wrong"}'::jsonb, 'a wrong PIN');
set local role postgres;
select ok(exists (select 1 from public.pin_attempts where staff_id = :'sam' and device_id = :'device' and not ok),
  '... is recorded against the member and the tablet');
select tests.sign('device_unlock', :'secret', :'tom');
set local role anon;
select is(public.device_unlock(:'secret', :'tom', '482915') ->> 'error', 'no_pin', 'a member without a PIN');
select tests.sign('device_unlock', :'secret', :'pia');
set local role anon;
select is(public.device_unlock(:'secret', :'pia', '482915') ->> 'error', 'not_staff', 'a player');
select tests.sign('device_unlock', :'secret', :'tom');
set local role anon;
select throws_ok(format('select public.device_unlock(%L, %L, %L)', :'secret', :'sam', '482915'), '42501',
  'device_unauthorized', 'a call signed for another member cannot unlock as this one');
set local role postgres;
update public.staff_pins set locked_until = now() + interval '10 minutes' where user_id = :'sam';
select tests.sign('device_unlock', :'secret', :'sam');
set local role anon;
select is(public.device_unlock(:'secret', :'sam', '482915') ->> 'error', 'locked', 'a locked PIN');
set local role postgres;
update public.staff_pins set locked_until = null, failed_count = 0 where user_id = :'sam';
-- Five wrong PINs in a row lock the member (the 4.8 rules, through the tablet).
select tests.sign('device_unlock', :'secret', :'sam');
set local role anon;
select is(array_agg(public.device_unlock(:'secret', :'sam', '00000' || n) ->> 'error' order by n),
  array['wrong', 'wrong', 'wrong', 'wrong', 'locked'], '5 wrong PINs on the tablet lock the member')
from generate_series(1, 5) n;
set local role postgres;
update public.staff_pins set locked_until = null, failed_count = 0 where user_id = :'sam';

-- ---------------------------------------------------------------------------
-- device_player_card
-- ---------------------------------------------------------------------------
select tests.sign('device_player_card', :'secret', :'sam');
set local role anon;
select public.device_player_card(:'secret', :'sam', :'token') as card \gset
select is(:'card'::jsonb ->> 'ok', 'true', 'device_player_card: the scanned player''s card');
select is(:'card'::jsonb -> 'player' ->> 'nickname', 'pia_d', '... with the player');
select is(:'card'::jsonb -> 'today_bookings', '[]'::jsonb, '... and today''s bookings');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'player.card_view' and actor_id = :'sam'
                  and device_id = :'device' and target = :'pia'), 'the view is credited to the member and the tablet');
select tests.sign('device_player_card', :'secret', :'sam');
set local role anon;
select is(public.device_player_card(:'secret', :'sam', 'dcp1.nope') ->> 'error', 'invalid', 'a bad code');
select tests.sign('device_player_card', :'secret', null);
set local role anon;
select is(public.device_player_card(:'secret', null, :'token') ->> 'error', 'not_staff', 'only for an unlocked member');
select tests.sign('device_player_card', :'secret', :'tom');
set local role anon;
select throws_ok(format('select public.device_player_card(%L, %L, %L)', :'secret', :'sam', :'token'), '42501',
  'device_unauthorized', 'a forged acting staff id is rejected');
set local role postgres;
update public.staff_devices set revoked_at = now() where id = :'device';
select tests.sign('device_player_card', :'secret', :'sam');
set local role anon;
select is(public.device_player_card(:'secret', :'sam', :'token') ->> 'error', 'device_revoked', 'a revoked tablet');
select tests.sign('device_unlock', :'secret', :'sam');
set local role anon;
select is(public.device_unlock(:'secret', :'sam', '482915') ->> 'error', 'device_revoked', '... cannot be unlocked');
set local role postgres;
update public.staff_devices set revoked_at = null where id = :'device';

-- ---------------------------------------------------------------------------
-- The staff path is unchanged
-- ---------------------------------------------------------------------------
select tests.login(:'sam');
select app_card from (select public.staff_player_card(:'token') ->> 'ok' as app_card) c \gset
select is(:'app_card'::text, 'true', 'staff_player_card still works for staff');
select is(public.staff_player_bookings_today(:'pia'), '[]'::jsonb, 'staff_player_bookings_today too');
select is(public.verify_player_token(:'token') ->> 'player_id', :'pia', 'verify_player_token too');
select tests.login(:'pia');
select throws_ok($$ select public.staff_player_bookings_today(gen_random_uuid()) $$, '42501', 'not_authorized',
  'players cannot read bookings of the day');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'player.card_view' and actor_id = :'sam' and device_id is null),
  'a staff view has no device');

-- No direct access to the internals.
set local role anon;
select throws_ok($$ select app.player_card('x', null, null, 'k') $$, '42501', null, 'the internals are not callable');
select throws_ok($$ select app.check_player_token('x', 'k') $$, '42501', null, '... nor the code check');
select throws_ok($$ select app.player_bookings_today(gen_random_uuid()) $$, '42501', null, '... nor app.player_bookings_today');

select * from finish();
rollback;
