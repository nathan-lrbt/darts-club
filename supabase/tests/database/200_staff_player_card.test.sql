-- Staff player card (task 15.2): who can open it, and what it shows.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player', p_birthdate date default '2000-01-01')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('first_name', 'Pia', 'last_name', 'Muster', 'birthdate', p_birthdate,
                             'terms_version', 't', 'privacy_version', 'p'), now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
create function tests.login(uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.qr(p_player uuid, p_age int default 0) returns text language sql security definer as $$
  select app.sign_player_token(p_player, floor(extract(epoch from now()))::bigint - p_age)
$$;
create function tests.obj(p_level int, p_pos int) returns uuid language sql as $$
  select o.id from public.objectives o join public.levels l on l.id = o.level_id
  where l.position = p_level and o.position = p_pos and l.active and o.active
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

-- Pia is 17: fermented drinks (16+) are fine, distilled (18+) are not.
select tests.create_user('pia@example.test', 'player', (current_date - interval '17 years 1 month')::date) as pia \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
update public.profiles set nickname = 'pia17' where id = :'pia';
insert into public.rewards (id, title, type, alcohol_category, validity_days) values
  ('00000000-0000-0000-0000-0000000000a1', '{"fr":"Shot offert"}', 'voucher', 'distilled', 30),
  ('00000000-0000-0000-0000-0000000000a2', '{"fr":"Café offert"}', 'voucher', 'none', 30),
  ('00000000-0000-0000-0000-0000000000a3', '{"fr":"1205 VIP"}', 'status', 'none', null);
insert into public.player_rewards (player_id, reward_id, source, expires_at, redeemed_at) values
  (:'pia', '00000000-0000-0000-0000-0000000000a1', 'manual', now() + interval '10 days', null),
  (:'pia', '00000000-0000-0000-0000-0000000000a2', 'manual', null, null),
  (:'pia', '00000000-0000-0000-0000-0000000000a2', 'manual', now() - interval '1 day', null),
  (:'pia', '00000000-0000-0000-0000-0000000000a2', 'manual', null, now()),
  (:'pia', '00000000-0000-0000-0000-0000000000a3', 'manual', null, null);
-- A pending witness request on a witnessed Rookie objective.
insert into public.objective_claims (player_id, objective_id, kind) values (:'pia', tests.obj(1, 4), 'witnessed');
select tests.qr(:'pia') as pia_qr \gset
-- Open all day today (and closed yesterday, so no after-midnight window applies).
delete from public.opening_exceptions;
insert into public.opening_exceptions (day, closed) values ((now() at time zone 'Europe/Zurich')::date - 1, true);
insert into public.opening_exceptions (day, closed, opens, closes)
values ((now() at time zone 'Europe/Zurich')::date, false, '00:00', '23:59:59.999999');

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.staff_player_card(text)', 'execute'),
  'anonymous callers cannot open a player card');
select tests.login(:'pia', 'aal2');
select throws_ok(format('select public.staff_player_card(%L)', :'pia_qr'), '42501', null,
  'staff_player_card: a player cannot open a card, even their own');
select tests.login(:'sam', 'aal1');
select throws_ok(format('select public.staff_player_card(%L)', :'pia_qr'), '42501', null,
  'staff need the authenticator (aal2)');

select tests.login(:'sam', 'aal2');
select is(public.staff_player_card('dcp1.nope') ->> 'error', 'invalid', 'a malformed code is refused');
select is(public.staff_player_card(tests.qr(:'pia', 600)) ->> 'error',
  'expired', 'an old code is refused');

-- ---------------------------------------------------------------------------
-- Content
-- ---------------------------------------------------------------------------
select public.staff_player_card(:'pia_qr') as card \gset
select is(((:'card'::jsonb) -> 'player') - 'id' - 'avatar_path',
  '{"nickname":"pia17","first_name":"Pia","last_name":"Muster","age":17}'::jsonb,
  'the card shows nickname, name and age');
select is((:'card'::jsonb) ->> 'checked_in', 'false', 'not checked in yet');
select is((:'card'::jsonb) #>> '{level,position}', '1', 'the current level');
select is((:'card'::jsonb) -> 'statuses', '[{"fr":"1205 VIP"}]'::jsonb, 'statuses such as VIP');
-- The Rookie welcome drink, plus the two of the fixtures still usable.
select is((select jsonb_agg(v #>> '{title,fr}' order by v #>> '{title,fr}') from jsonb_array_elements((:'card'::jsonb) -> 'vouchers') v),
  '["Boisson sans alcool offerte", "Café offert", "Shot offert"]'::jsonb,
  'only vouchers that can still be used: not redeemed, not expired');
select is((select v ->> 'redeemable' from jsonb_array_elements((:'card'::jsonb) -> 'vouchers') v
           where v #>> '{title,fr}' = 'Shot offert'), 'false', 'a distilled voucher is not redeemable at 17');
select is((select v ->> 'min_age' from jsonb_array_elements((:'card'::jsonb) -> 'vouchers') v
           where v #>> '{title,fr}' = 'Shot offert'), '18', 'and the card says from which age');
select is((select jsonb_agg(o #>> '{title,en}') from jsonb_array_elements((:'card'::jsonb) -> 'staff_objectives') o),
  '["Complete a first training session"]'::jsonb,
  'staff objectives of unlocked levels only (Rookie)');
select is((select jsonb_agg(c #>> '{title,en}') from jsonb_array_elements((:'card'::jsonb) -> 'pending_claims') c),
  '["Score 20+ three times"]'::jsonb, 'pending witness requests');

-- After acting, the card follows.
select is(public.staff_check_in(:'pia_qr') ->> 'ok', 'true', 'staff check the player in from the card');
select is(public.staff_validate(:'pia_qr', tests.obj(1, 10)) ->> 'ok', 'true', 'and validate the training session');
select public.staff_player_card(:'pia_qr') as card2 \gset
select is((:'card2'::jsonb) ->> 'checked_in' || ' ' || jsonb_array_length((:'card2'::jsonb) -> 'staff_objectives'),
  'true 0', 'the card now shows the check-in, and the objective is gone');

set local role postgres;
select is((select count(*)::int from audit.entries where event = 'player.card_view' and target = :'pia'::text
           and actor_id = :'sam'), 2, 'every card view is audited with the staff member and the player');

select * from finish();
rollback;
