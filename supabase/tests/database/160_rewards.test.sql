-- Rewards: seed, triggers, grants, redemption with age rules, wallet (tasks 9.1, 9.2).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(47);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player', p_birthdate date default '2000-01-01')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('first_name', 'F', 'last_name', 'L', 'birthdate', p_birthdate,
                             'terms_version', 't', 'privacy_version', 'p'), now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
create function tests.login(uid uuid, p_aal text default 'aal1', p_verified boolean default true)
returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.reward(p_fr text) returns uuid language sql as $$
  select id from public.rewards where title ->> 'fr' = p_fr
$$;
create function tests.held(p_player uuid, p_fr text) returns public.player_rewards language sql as $$
  select pr.* from public.player_rewards pr where pr.player_id = p_player and pr.reward_id = tests.reward(p_fr)
  order by granted_at desc limit 1
$$;
create function tests.today() returns date language sql as $$ select (now() at time zone 'Europe/Zurich')::date $$;
create function tests.qr(p_player uuid) returns text language sql security definer as $$
  select app.sign_player_token(p_player, floor(extract(epoch from now()))::bigint)
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- Seed and level rewards (9.1)
-- ---------------------------------------------------------------------------
select results_eq($$ select l.position, count(*)::int from public.reward_triggers t join public.levels l on l.id = t.level_id
                     group by l.position order by 1 $$,
  $$ values (1, 2), (2, 2), (3, 2), (4, 2), (5, 2) $$, 'seed: a badge and a perk per level');
select is((select type from public.rewards r join public.reward_triggers t on t.reward_id = r.id
           join public.levels l on l.id = t.level_id where l.position = 5 and r.type <> 'badge'), 'status',
  'seed: Legend grants the 1205 VIP status');
select is((select alcohol_category from public.rewards where title ->> 'fr' = 'Bière pression offerte'), 'fermented',
  'seed: the Challenger beer is fermented');

select tests.create_user('pia@example.test') as pia \gset
select is((select count(*)::int from public.player_rewards where player_id = :'pia' and source = 'level'), 2,
  'rewards_on_level_unlock: unlocking Rookie at sign-up grants the Rookie badge and soft drink');
select is((tests.held(:'pia', 'Boisson sans alcool offerte')).expires_at, app.end_of_club_day(app.visit_day() + 60),
  'vouchers expire at the end of their last valid day');
select is((tests.held(:'pia', 'Badge Rookie')).expires_at, null, 'badges do not expire');

update public.levels set unlock_threshold = 1 where position = 1 and active;
select app.evaluate_player(:'pia');
select ok((tests.held(:'pia', 'Badge Challenger')).id is not null and (tests.held(:'pia', 'Bière pression offerte')).id is not null,
  'grant_triggered_rewards: unlocking Challenger grants its badge and the draught beer');
select is((tests.held(:'pia', 'Bière pression offerte')).available_from, null, 'an adult can use an alcohol voucher at once');

-- A trigger change only affects later unlocks
insert into public.rewards (title, type, validity_days) values ('{"fr":"Sandwich offert"}', 'voucher', 30);
update public.reward_triggers set reward_id = tests.reward('Sandwich offert')
where reward_id = tests.reward('Boisson sans alcool offerte');
select tests.create_user('max@example.test') as max \gset
select ok((tests.held(:'max', 'Sandwich offert')).id is not null and (tests.held(:'max', 'Boisson sans alcool offerte')).id is null,
  'players unlocking Rookie after the change get the sandwich');
select ok((tests.held(:'pia', 'Boisson sans alcool offerte')).id is not null, 'and earlier players keep their soft drink');

-- Objective triggers
insert into public.reward_triggers (reward_id, trigger_type, objective_id)
select tests.reward('Sandwich offert'), 'objective', o.id from public.objectives o join public.levels l on l.id = o.level_id
where l.position = 1 and o.position = 2 and l.active;
insert into public.visits (player_id, visit_day, method) values (:'max', app.visit_day(), 'self');
select is((select count(*)::int from public.player_rewards where player_id = :'max' and source = 'objective'), 1,
  'rewards_on_completion: completing an objective grants its rewards');
select throws_ok($$ insert into public.reward_triggers (reward_id, trigger_type) select id, 'level' from public.rewards limit 1 $$,
  '23514', null, 'a trigger points at exactly one level or objective');

-- Under-age players and alcohol
select tests.create_user('kim@example.test', 'player', (tests.today() - interval '17 years' - interval '10 days')::date) as kim \gset
select tests.create_user('leo@example.test', 'player', (tests.today() - interval '16 years' - interval '1 day')::date) as leo \gset
insert into public.rewards (title, type, alcohol_category, validity_days) values ('{"fr":"Shot offert"}', 'voucher', 'distilled', 30);
select app.grant_reward(:'kim', tests.reward('Shot offert'), 'manual', null, null, 'test');
select is((tests.held(:'kim', 'Shot offert')).available_from,
  (select app.date_reaching_age(birthdate, 18) from public.profiles where id = :'kim'),
  'grant_reward: an under-age player gets "available from" their 18th birthday');
select is((tests.held(:'kim', 'Shot offert')).expires_at,
  app.end_of_club_day((tests.held(:'kim', 'Shot offert')).available_from + 60),
  'and the expiry moves to 60 days after that date');
select is(app.date_reaching_age('2008-02-29', 18), '2026-03-01'::date, 'date_reaching_age: 29 February counts as 1 March');
select is(app.date_reaching_age('2008-05-10', 18), '2026-05-10'::date, 'date_reaching_age: the birthday itself');
select is(app.end_of_club_day('2026-12-04'), '2026-12-04 23:00:00+00'::timestamptz, 'end_of_club_day: midnight in Zurich');
select is(app.reward_min_age('distilled') || '/' || app.reward_min_age('fermented') || '/' || app.reward_min_age('none'), '18/16/0',
  'reward_min_age: from the alcohol settings');

-- ---------------------------------------------------------------------------
-- Manual grant (admins)
-- ---------------------------------------------------------------------------
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.login(:'sam', 'aal2');
select throws_ok(format('select public.grant_reward(%L, %L, %L)', :'pia', tests.reward('Sandwich offert'), 'x'),
  '42501', 'not_authorized', 'staff cannot grant rewards');
select tests.login(:'ada', 'aal2');
select is(public.grant_reward(:'pia', tests.reward('Sandwich offert'), ' ') ->> 'error', 'reason_required', 'a reason is required');
select is(public.grant_reward(gen_random_uuid(), tests.reward('Sandwich offert'), 'x') ->> 'error', 'player_not_found', 'unknown player');
select is(public.grant_reward(:'pia', gen_random_uuid(), 'x') ->> 'error', 'reward_not_found', 'unknown reward');
select is(public.grant_reward(:'pia', tests.reward('Sandwich offert'), 'birthday') ->> 'ok', 'true', 'an admin grants a sandwich for a birthday');
set local role postgres;
select ok((tests.held(:'pia', 'Sandwich offert')).grant_reason = 'birthday'
      and exists (select 1 from audit.entries where event = 'reward.grant' and target = :'pia'),
  'with the reason, and audited');

-- ---------------------------------------------------------------------------
-- Redemption (staff, from the player's QR code)
-- ---------------------------------------------------------------------------
insert into public.rewards (title, type, alcohol_category) values ('{"fr":"Bière test"}', 'voucher', 'fermented');
select app.grant_reward(:'leo', tests.reward('Bière test'), 'manual', null, null, 'test');
select app.grant_reward(:'leo', tests.reward('Shot offert'), 'manual', null, null, 'test');

select tests.login(:'pia');
select throws_ok(format('select public.redeem_reward(%L, %L)', tests.qr(:'pia'), (tests.held(:'pia', 'Sandwich offert')).id),
  '42501', 'not_authorized', 'a player cannot redeem their own voucher');
select tests.login(:'sam', 'aal1');
select throws_ok(format('select public.redeem_reward(%L, %L)', tests.qr(:'pia'), (tests.held(:'pia', 'Sandwich offert')).id),
  '42501', 'not_authorized', 'staff need their authenticator step');

select tests.login(:'sam', 'aal2');
select is(public.redeem_reward('dcp1.bad', (tests.held(:'pia', 'Sandwich offert')).id) ->> 'error', 'invalid', 'an invalid QR code is refused');
select is(public.redeem_reward(tests.qr(:'max'), (tests.held(:'pia', 'Sandwich offert')).id) ->> 'error', 'not_found',
  'a voucher can only be redeemed with its owner''s QR code');
select is(public.redeem_reward(tests.qr(:'pia'), (tests.held(:'pia', 'Badge Rookie')).id) ->> 'error', 'not_voucher', 'badges are not redeemed');
select is(public.redeem_reward(tests.qr(:'kim'), (tests.held(:'kim', 'Shot offert')).id) - 'age',
  '{"ok": false, "error": "under_age", "min_age": 18}'::jsonb, 'a 17-year-old cannot redeem a distilled voucher');
select is(public.redeem_reward(tests.qr(:'leo'), (tests.held(:'leo', 'Shot offert')).id) ->> 'age', '16', 'the refusal states the age');
select is(public.redeem_reward(tests.qr(:'leo'), (tests.held(:'leo', 'Bière test')).id) ->> 'ok', 'true',
  'a 16-year-old redeems a fermented voucher');
select is(public.redeem_reward(tests.qr(:'leo'), (tests.held(:'leo', 'Bière test')).id) ->> 'error', 'already_redeemed',
  'a voucher is redeemed only once');
set local role postgres;
select ok((tests.held(:'leo', 'Bière test')).redeemed_by = :'sam'::uuid
      and exists (select 1 from audit.entries where event = 'reward.redeem' and target = :'leo'),
  'the redemption records the staff member and is audited');
update public.player_rewards set expires_at = now() - interval '1 minute' where id = (tests.held(:'pia', 'Sandwich offert')).id;
select tests.login(:'sam', 'aal2');
select is(public.redeem_reward(tests.qr(:'pia'), (tests.held(:'pia', 'Sandwich offert')).id) ->> 'error', 'expired',
  'an expired voucher is refused');

-- Granted rewards are deactivated, never deleted
set local role postgres;
select throws_ok(format('delete from public.rewards where id = %L', tests.reward('Bière pression offerte')), '23503', null,
  'a reward that was granted cannot be deleted');
update public.rewards set active = false where id = tests.reward('Bière pression offerte');
select tests.login(:'sam', 'aal2');
select is(public.redeem_reward(tests.qr(:'pia'), (tests.held(:'pia', 'Bière pression offerte')).id) ->> 'ok', 'true',
  'vouchers of a deactivated reward stay valid');

-- ---------------------------------------------------------------------------
-- Wallet and access
-- ---------------------------------------------------------------------------
select tests.login(:'pia', 'aal1', false);
select throws_ok('select public.my_wallet()', '42501', 'not_authorized', 'my_wallet: an unverified session is refused');
select tests.login(:'pia');
select public.my_wallet() as wallet \gset
select is(jsonb_array_length(:'wallet'::jsonb -> 'badges'), 2, 'the wallet lists the badges (Rookie, Challenger)');
select ok(jsonb_array_length(:'wallet'::jsonb -> 'available') = 1 and jsonb_array_length(:'wallet'::jsonb -> 'redeemed') = 1
      and jsonb_array_length(:'wallet'::jsonb -> 'expired') = 1,
  'vouchers grouped into available (soft drink), redeemed (beer) and expired (sandwich)');
select is(:'wallet'::jsonb -> 'redeemed' -> 0 -> 'title' ->> 'fr', 'Bière pression offerte',
  'a deactivated reward still shows in its holder''s wallet');
set local role postgres;
select app.date_reaching_age(birthdate, 18)::text as kim_18 from public.profiles where id = :'kim' \gset
update public.rewards set active = false where title ->> 'fr' = 'Badge Legend';
select tests.login(:'kim');
select is((select x ->> 'available_from' from jsonb_array_elements(public.my_wallet() -> 'available') x
           where x -> 'title' ->> 'fr' = 'Shot offert'), :'kim_18',
  'an under-age player sees "available from <date>"');
select is((select count(*)::int from public.player_rewards where player_id <> :'kim'), 0,
  'player_rewards_select: another player''s wallet returns no data');
select is((select array_agg(title ->> 'fr') from public.rewards where not active), array['Bière pression offerte'],
  'rewards_select: players see inactive rewards they hold, not others (Legend badge)');
select ok((select count(*) = 10 from public.reward_triggers where level_id is not null), 'reward_triggers_select: triggers are readable');
select tests.login(:'sam', 'aal2');
select ok((select count(distinct player_id) >= 4 from public.player_rewards), 'staff see every player''s rewards');

set local role postgres;
select ok(not has_function_privilege('anon', 'public.my_wallet()', 'execute')
      and not has_function_privilege('anon', 'public.redeem_reward(text, uuid)', 'execute')
      and not has_function_privilege('authenticated', 'app.grant_reward(uuid, uuid, text, uuid, uuid, text)', 'execute'),
  'anonymous callers have no access, and API users cannot grant rewards directly');

select * from finish();
rollback;
