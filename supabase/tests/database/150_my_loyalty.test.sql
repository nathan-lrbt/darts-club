-- my_loyalty: the player's overview (task 8.8).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

create schema tests;
create function tests.create_user(p_email text)
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
  return uid;
end $$;
create function tests.login(uid uuid, p_verified boolean default true)
returns void language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  set local role postgres;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, 'aal1');
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', 'aal1', 'session_id', sid, 'app_role', 'player', 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.obj(p_level int, p_pos int) returns uuid language sql as $$
  select o.id from public.objectives o join public.levels l on l.id = o.level_id
  where l.position = p_level and o.position = p_pos and l.active and o.active
$$;
-- The automatic engine is tested on the catalog as seeded. Until game scoring,
-- training and tournaments exist, most of these objectives use interim manual modes
-- (migration 20261204170000_poc_objective_modes); this puts them back to automatic.
update public.objectives o
set mode = 'automatic', kind = s.kind, target = s.target, metric = s.metric,
    metric_param = s.param, metric_length = s.len
from (values
    (1, 3, 'one_off', 1, 'games_played', null::int, null::int),
    (1, 4, 'counter', 3, 'rounds_at_least', 20, null),
    (1, 6, 'counter', 30, 'play_minutes', null, null),
    (1, 7, 'one_off', 1, 'traditional_lane_played', null, null),
    (1, 8, 'one_off', 1, 'electronic_lane_played', null, null),
    (1, 10, 'one_off', 1, 'training_sessions_completed', null, null),
    (2, 1, 'counter', 5, 'games_played', null, null),
    (2, 3, 'one_off', 1, 'best_round_at_least', 40, null),
    (2, 4, 'counter', 3, 'rounds_at_least', 60, null),
    (2, 5, 'counter', 5, 'triples', null, null),
    (2, 6, 'counter', 3, 'doubles', null, null),
    (2, 7, 'counter', 120, 'play_minutes', null, null),
    (2, 8, 'one_off', 1, 'friend_referred', null, null),
    (2, 9, 'one_off', 1, 'club_challenge_completed', null, null),
    (2, 10, 'one_off', 1, 'good_round_streak', 40, 3),
    (3, 1, 'counter', 20, 'games_played', null, null),
    (3, 4, 'counter', 10, 'triples', null, null),
    (3, 5, 'counter', 5, 'doubles', null, null),
    (3, 6, 'counter', 3, 'rounds_at_least', 60, null),
    (3, 7, 'one_off', 1, 'both_lane_types_played', null, null),
    (3, 8, 'one_off', 1, 'tournaments_entered', null, null),
    (3, 9, 'counter', 5, 'training_sessions_completed', null, null),
    (3, 10, 'one_off', 1, 'personal_best_beaten', null, null),
    (4, 1, 'counter', 50, 'games_played', null, null),
    (4, 4, 'counter', 20, 'triples', null, null),
    (4, 5, 'counter', 10, 'doubles', null, null),
    (4, 6, 'counter', 5, 'rounds_at_least', 80, null),
    (4, 7, 'counter', 3, 'tournaments_entered', null, null),
    (4, 8, 'one_off', 1, 'tournament_matches_won', null, null),
    (4, 9, 'counter', 10, 'training_sessions_completed', null, null),
    (4, 10, 'counter', 2, 'personal_best_beaten', null, null),
    (5, 1, 'counter', 100, 'games_played', null, null),
    (5, 4, 'counter', 50, 'triples', null, null),
    (5, 5, 'counter', 20, 'doubles', null, null),
    (5, 6, 'counter', 10, 'rounds_at_least', 100, null),
    (5, 7, 'counter', 10, 'tournaments_entered', null, null),
    (5, 8, 'one_off', 1, 'tournament_final_reached', null, null),
    (5, 9, 'counter', 25, 'training_sessions_completed', null, null)
  ) as s (lvl, pos, kind, target, metric, param, len), public.levels l
where l.id = o.level_id and l.position = s.lvl and o.position = s.pos;

grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select tests.create_user('pia@example.test') as pia \gset
insert into public.visits (player_id, visit_day, method) values (:'pia', app.visit_day(), 'self');
insert into public.player_metrics (player_id, metric, value) values (:'pia', 'play_minutes', 12), (:'pia', 'triples', 2);
-- A pending witness request (on a test objective in level 1) and a revoked self-declared claim.
insert into public.objectives (level_id, position, title, kind, target, mode)
select id, 11, '{"fr":"Témoin"}', 'one_off', 1, 'witnessed' from public.levels where position = 1 and active
returning id as witnessed \gset
insert into public.objective_claims (player_id, objective_id, kind) values (:'pia', :'witnessed', 'witnessed');
insert into public.objective_completions (player_id, objective_id, source, revoked_at, revoke_reason)
values (:'pia', tests.obj(1, 5), 'self_declared', now(), 'not confirmed');
insert into public.objective_claims (player_id, objective_id, kind, status, confirmed_at)
values (:'pia', tests.obj(1, 5), 'self_declared', 'confirmed', now());
update public.objectives set count_since_unlock = true where id = tests.obj(2, 1);

select tests.login(:'pia', false);
select throws_ok('select public.my_loyalty()', '42501', 'not_authorized', 'my_loyalty: an unverified session is refused');

select tests.login(:'pia');
select public.my_loyalty() as overview \gset
select is((:'overview'::jsonb ->> 'current_level_id')::uuid,
  (select id from public.levels where position = 1 and active), 'the current level is Rookie');
select is((:'overview'::jsonb ->> 'completed_total')::int, 2, 'completed objectives: account and first visit');
select is((:'overview'::jsonb ->> 'objectives_total')::int, 51, 'out of every active objective (dynamic total)');
select is(jsonb_array_length(:'overview'::jsonb -> 'levels'), 5, 'every active level is listed');
select is(:'overview'::jsonb -> 'levels' -> 0 ->> 'unlocked', 'true', 'level 1 is unlocked');
select is(:'overview'::jsonb -> 'levels' -> 1 ->> 'unlocked', 'false', 'level 2 is locked');
select is((:'overview'::jsonb -> 'levels' -> 0 ->> 'completed')::int, 2, 'completed count per level');
select is(:'overview'::jsonb -> 'levels' -> 0 -> 'objectives' -> 5 ->> 'progress', '12',
  '"Play 30 minutes" shows its progress');
select is(:'overview'::jsonb -> 'levels' -> 0 -> 'objectives' -> 4 ->> 'revoke_reason', 'not confirmed',
  'a revoked objective shows the reason');
select is(:'overview'::jsonb -> 'levels' -> 0 -> 'objectives' -> 10 -> 'pending_claim' ->> 'id',
  (select id::text from public.objective_claims where objective_id = :'witnessed'), 'a pending witness request is shown');
select is(:'overview'::jsonb -> 'levels' -> 1 -> 'objectives' -> 4 ->> 'progress', '2',
  'locked levels show counters accumulating ("Hit 5 triples" at 2)');
select is(:'overview'::jsonb -> 'levels' -> 1 -> 'objectives' -> 0 ->> 'progress', '0',
  'objectives counted since unlock show nothing before the unlock');
select is(:'overview'::jsonb -> 'next_objective' ->> 'id', tests.obj(1, 9)::text,
  'next suggested objective: highest progress ratio in the current level ("Second visit" 1/2 over 12/30 minutes)');
select is((:'overview'::jsonb ->> 'self_declared_left')::int, 2, 'self-declared claims left today');

set local role postgres;
select ok(not has_function_privilege('anon', 'public.my_loyalty()', 'execute'), 'anonymous callers have no access');

select * from finish();
rollback;
