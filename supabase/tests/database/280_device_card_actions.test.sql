-- Actions from the player card on a staff tablet, confirmed with the PIN (task 4.10).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(30);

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
insert into public.staff_pins (user_id, pin_hash) values (:'sam', extensions.crypt('482915', extensions.gen_salt('bf', 4)));
\set secret 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
insert into public.staff_devices (name, secret_hash, paired_at) values ('Bar tablet', app.sha256_hex(:'secret'), now())
returning id as device \gset
select app.sign_player_token(:'pia', extract(epoch from now())::bigint) as token \gset
-- A coffee voucher, the Rookie training objective (staff) and a staff counter for the test.
insert into public.rewards (id, title, type, alcohol_category, validity_days)
values ('00000000-0000-0000-0000-0000000000c1', '{"fr":"Café offert"}', 'voucher', 'none', 30);
insert into public.player_rewards (player_id, reward_id, source) values (:'pia', '00000000-0000-0000-0000-0000000000c1', 'manual')
returning id as voucher \gset
select o.id as training from public.objectives o join public.levels l on l.id = o.level_id
where l.position = 1 and o.mode = 'staff' and o.active and l.active order by o.position limit 1 \gset
insert into public.objectives (level_id, position, title, kind, target, mode)
select id, 99, '{"fr":"Compteur test"}', 'counter', 3, 'staff' from public.levels where position = 1 and active
returning id as counter \gset
-- Open all day today (and closed yesterday, so no after-midnight window applies).
delete from public.opening_exceptions;
insert into public.opening_exceptions (day, closed) values ((now() at time zone 'Europe/Zurich')::date - 1, true);
insert into public.opening_exceptions (day, closed, opens, closes)
values ((now() at time zone 'Europe/Zurich')::date, false, '00:00', '23:59:59.999999');

-- Calls device_card_action as the back-office server would, signed for p_staff.
create function tests.act(p_staff uuid, p_pin text, p_action text, p_id uuid default null)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform tests.sign('device_card_action', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', p_staff);
  set local role anon;
  r := public.device_card_action('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', p_staff, p_pin,
                                 current_setting('tests.token'), p_action, p_id);
  set local role postgres;
  return r;
end $$;
select set_config('tests.token', :'token', true);

-- ---------------------------------------------------------------------------
-- The PIN, for every action
-- ---------------------------------------------------------------------------
select is(tests.act(:'sam', '000001', 'redeem', :'voucher') ->> 'error', 'pin_wrong',
  'device_card_action: a wrong PIN refuses the action');
select is((select redeemed_at from public.player_rewards where id = :'voucher'), null, '... nothing is redeemed');
select ok(exists (select 1 from public.pin_attempts where staff_id = :'sam' and device_id = :'device' and not ok),
  '... and the failure counts towards the lockout');
select is(tests.act(:'tom', '482915', 'check_in') ->> 'error', 'pin_no_pin', 'a member without a PIN');
select is(tests.act(:'sam', '482915', 'dance') ->> 'error', 'invalid_action', 'an unknown action');
select is(tests.act(:'sam', '482915', 'redeem') ->> 'error', 'invalid_action', 'an action without its target');

-- ---------------------------------------------------------------------------
-- Each action, credited to the member and the tablet
-- ---------------------------------------------------------------------------
select is(tests.act(:'sam', '482915', 'redeem', :'voucher') ->> 'ok', 'true', 'redeem: the voucher is redeemed');
select is((select redeemed_by from public.player_rewards where id = :'voucher'), :'sam'::uuid, '... by the member');
select ok(exists (select 1 from audit.entries where event = 'reward.redeem' and actor_id = :'sam'
                  and device_id = :'device' and target = :'pia'), '... and the audit log records the member and the tablet');
select is(tests.act(:'sam', '482915', 'redeem', :'voucher') ->> 'error', 'already_redeemed', '... once');

select is(tests.act(:'sam', '482915', 'check_in') ->> 'status', 'checked_in', 'check_in: the player is recorded as arrived');
select ok(exists (select 1 from public.visits where player_id = :'pia' and staff_id = :'sam'), '... by the member');
select ok(exists (select 1 from audit.entries where event = 'staff_device.card_action' and actor_id = :'sam'
                  and device_id = :'device' and after ->> 'action' = 'check_in'), '... on the tablet');

select is(tests.act(:'sam', '482915', 'validate', :'training') ->> 'ok', 'true', 'validate: the objective is validated');
select ok(exists (select 1 from audit.entries where event = 'staff_device.card_action' and actor_id = :'sam'
                  and device_id = :'device' and after ->> 'action' = 'validate'), '... on the tablet');
select is(tests.act(:'sam', '482915', 'validate', :'training') ->> 'error', 'already_completed', '... once');

select is(tests.act(:'sam', '482915', 'increment', :'counter') ->> 'progress', '1', 'increment: adds one');
select is(tests.act(:'sam', '482915', 'increment', :'training') ->> 'error', 'already_completed',
  '... refused on a completed objective');
select is((select count(*)::int from audit.entries where event = 'staff_device.card_action' and after ->> 'action' = 'increment'),
  1, 'refused actions are not logged as done');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------
select set_config('tests.token', 'dcp1.nope', true);
select is(tests.act(:'sam', '482915', 'check_in') ->> 'error', 'invalid', 'a bad player code');
select set_config('tests.token', :'token', true);
select tests.sign('device_card_action', :'secret', :'tom');
set local role anon;
select throws_ok(format('select public.device_card_action(%L, %L, %L, %L, %L)', :'secret', :'sam', '482915', :'token', 'check_in'),
  '42501', 'device_unauthorized', 'a forged acting staff id is rejected');
select tests.sign('device_card_action', :'secret', null);
set local role anon;
select is(public.device_card_action(:'secret', null, '482915', :'token', 'check_in') ->> 'error', 'not_staff',
  'an action needs a member');
set local role postgres;
update public.staff_devices set revoked_at = now() where id = :'device';
select is(tests.act(:'sam', '482915', 'check_in') ->> 'error', 'device_revoked', 'a revoked tablet');
update public.staff_devices set revoked_at = null where id = :'device';
update public.staff_pins set locked_until = now() + interval '5 minutes' where user_id = :'sam';
select is(tests.act(:'sam', '482915', 'check_in') ->> 'error', 'pin_locked', 'a locked PIN');

-- ---------------------------------------------------------------------------
-- The staff path is unchanged
-- ---------------------------------------------------------------------------
insert into public.player_rewards (player_id, reward_id, source) values (:'pia', '00000000-0000-0000-0000-0000000000c1', 'manual')
returning id as voucher2 \gset
select tests.login(:'sam');
select is(public.redeem_reward(:'token', :'voucher2') ->> 'ok', 'true', 'redeem_reward still works for staff');
select is(public.staff_increment(:'token', :'counter') ->> 'progress', '2', 'staff_increment too');
select is(public.staff_increment(:'token', :'counter', 0) ->> 'error', 'invalid_amount', '... within 1 to 100');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'reward.redeem' and actor_id = :'sam'
                  and device_id is null and after ->> 'player_reward_id' = :'voucher2'), 'a staff redemption has no device');

set local role anon;
select throws_ok($$ select app.redeem_voucher(gen_random_uuid(), gen_random_uuid(), null, null) $$, '42501', null,
  'the internals are not callable');
select throws_ok($$ select app.card_increment(gen_random_uuid(), gen_random_uuid(), 1, null) $$, '42501', null,
  '... nor app.card_increment or app.card_validate');

select * from finish();
rollback;
