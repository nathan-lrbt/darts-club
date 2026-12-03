-- Loyalty core: structure, seed catalog, metrics, evaluation, level unlock (tasks 8.1–8.3, 8.6).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(44);

create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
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
create function tests.visit(p_player uuid, p_days_ago int) returns void language sql as $$
  insert into public.visits (player_id, visit_day, method) values (p_player, current_date - p_days_ago, 'self')
$$;
-- Objective id by level position and objective position.
create function tests.obj(p_level int, p_pos int) returns uuid language sql as $$
  select o.id from public.objectives o join public.levels l on l.id = o.level_id
  where l.position = p_level and o.position = p_pos and l.active and o.active
$$;
create function tests.done(p_player uuid, p_objective uuid) returns boolean language sql as $$
  select exists (select 1 from public.objective_completions
                 where player_id = p_player and objective_id = p_objective and revoked_at is null)
$$;
create function tests.level_pos(p_player uuid) returns int language sql as $$
  select position from public.levels where id = app.current_level(p_player)
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- Seed catalog (8.6)
-- ---------------------------------------------------------------------------
select results_eq($$ select l.position, count(o.id)::int, l.unlock_threshold from public.levels l
                     join public.objectives o on o.level_id = l.id and o.active
                     where l.active group by l.position, l.unlock_threshold order by 1 $$,
  $$ values (1, 10, 10), (2, 10, 10), (3, 10, 10), (4, 10, 10), (5, 10, 10) $$,
  'seed: 5 levels with 10 active objectives each and a threshold of 10');
select is((select name ->> 'en' from public.levels where position = 5 and active), '05 Legend', 'seed: level names');
select is((select count(*)::int from public.objectives where title ->> 'en' is null or title ->> 'fr' is null), 0,
  'seed: every objective has French and English titles');
select results_eq($$ select mode, count(*)::int from public.objectives group by mode order by mode $$,
  $$ values ('automatic', 7), ('self_declared', 11), ('staff', 12), ('witnessed', 20) $$,
  'seed: interim POC modes (only visits and account creation are automatic)');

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

-- ---------------------------------------------------------------------------
-- Structure rules (8.1)
-- ---------------------------------------------------------------------------
set constraints all immediate;
select throws_ok($$ update public.levels set unlock_threshold = 12 where position = 1 and active $$,
  '23514', 'threshold_above_objectives', 'check_level_threshold: a threshold above the active objective count is refused');
select throws_ok($$ update public.objectives set active = false where id = tests.obj(2, 1) $$,
  '23514', 'threshold_above_objectives', 'deactivating an objective below the threshold is refused');
set constraints all deferred;
select lives_ok($$ update public.levels set unlock_threshold = 9 where position = 2 and active;
                   update public.objectives set active = false where id = tests.obj(2, 10);
                   update public.objectives set active = true
                   where position = 10 and level_id = (select id from public.levels where position = 2 and active) $$,
  'threshold and objectives can change together (checked at commit)');
update public.levels set unlock_threshold = 10 where position = 2 and active;
select throws_ok($$ insert into public.objectives (level_id, position, title, kind, target, mode)
                    select level_id, 11, '{"fr":"x"}', 'one_off', 2, 'staff' from public.objectives limit 1 $$,
  '23514', null, 'a one-off objective has a target of 1');
select throws_ok($$ insert into public.objectives (level_id, position, title, kind, target, mode)
                    select level_id, 11, '{"fr":"x"}', 'one_off', 1, 'automatic' from public.objectives limit 1 $$,
  '23514', null, 'an automatic objective needs a metric');
select throws_ok($$ insert into public.objectives (level_id, position, title, kind, target, mode, metric)
                    select level_id, 11, '{"fr":"x"}', 'counter', 3, 'automatic', 'rounds_at_least' from public.objectives limit 1 $$,
  '23514', null, 'a parametric metric needs its parameter');
select ok(exists(select 1 from audit.entries where event = 'levels.update'), 'structure changes are audited');
select is(app.objective_metric_key('good_round_streak', 40, 3), 'good_round_streak:40:3', 'objective_metric_key: streak key');
select is(app.objective_metric_key('best_round_at_least', 80, null), 'best_round', 'objective_metric_key: best round');
select is(app.objective_metric_key(null, null, null), null, 'objective_metric_key: manual objective');

-- ---------------------------------------------------------------------------
-- New player and visits (8.2, 8.3)
-- ---------------------------------------------------------------------------
select tests.create_user('pia@example.test') as pia \gset
select is(tests.level_pos(:'pia'), 1, 'a new player starts at level 1');
select ok(tests.done(:'pia', tests.obj(1, 1)), 'loyalty_on_profile_created: "Create your account" completes automatically');
select is((select source from public.objective_completions where player_id = :'pia' and objective_id = tests.obj(1, 1)),
  'automatic', 'with source automatic');
select ok(not tests.done(:'pia', tests.obj(1, 2)), 'no visit yet');

select tests.visit(:'pia', 0);
select ok(tests.done(:'pia', tests.obj(1, 2)), 'loyalty_on_visit: the first visit completes "First visit"');
select is(app.objective_progress(:'pia', tests.obj(1, 9)), 1::bigint, 'objective_progress: "Second visit" at 1/2');
select tests.visit(:'pia', 1);
select ok(tests.done(:'pia', tests.obj(1, 9)), 'the second visit completes "Second visit"');
select is((select value from public.player_metrics where player_id = :'pia' and metric = 'visits'), 2::bigint,
  'bump_metric: the visits counter');

-- Locked level: counters accumulate, nothing completes
select tests.visit(:'pia', 2);
select ok(not tests.done(:'pia', tests.obj(2, 2)), 'a met objective in a locked level is not completed');
select is(app.level_completed_count(:'pia', app.current_level(:'pia')), 3, 'level_completed_count: 3 Rookie objectives');

-- Lowering the Rookie threshold unlocks Challenger, and its met objectives complete at once
update public.levels set unlock_threshold = 3 where position = 1 and active;
select app.evaluate_player(:'pia');
select is(tests.level_pos(:'pia'), 2, 'evaluate_player: reaching the threshold unlocks the next level');
select ok(tests.done(:'pia', tests.obj(2, 2)), 'catch-up: "3 visits" in the unlocked level completes immediately');
select is((select (baseline ->> 'visits')::int from public.player_levels pl join public.levels l on l.id = pl.level_id
           where pl.player_id = :'pia' and l.position = 2), 3, 'unlock_level: metric baseline recorded at unlock');

-- best_round_at_least reads the best round
select app.bump_metric(:'pia', 'best_round', 38, true);
select ok(not tests.done(:'pia', tests.obj(2, 3)), 'a best round of 38 does not complete "Score 40"');
select app.bump_metric(:'pia', 'best_round', 45, true);
select app.bump_metric(:'pia', 'best_round', 12, true);
select is((select value from public.player_metrics where player_id = :'pia' and metric = 'best_round'), 45::bigint,
  'best values keep the maximum');
select ok(tests.done(:'pia', tests.obj(2, 3)), 'a best round of 45 completes "Score 40 in one round"');

-- Counted since unlock
update public.objectives set count_since_unlock = true where id = tests.obj(2, 1);
select app.bump_metric(:'pia', 'games_played', 4);
select is(app.objective_progress(:'pia', tests.obj(2, 1)), 4::bigint, 'since-unlock counters subtract the baseline (0 games then)');
update public.player_levels set baseline = baseline || '{"games_played": 3}'
where player_id = :'pia' and level_id = (select level_id from public.objectives where id = tests.obj(2, 1));
select is(app.objective_progress(:'pia', tests.obj(2, 1)), 1::bigint, 'and never count what came before the unlock');

-- Manual counters and level_objectives_completed
insert into public.player_metrics (player_id, metric, value) values (:'pia', 'objective:' || tests.obj(5, 10), 2);
select is(app.objective_progress(:'pia', tests.obj(5, 10)), 2::bigint, 'manual objectives read their own counter');
insert into public.objectives (level_id, position, title, kind, target, mode, metric)
select level_id, 11, '{"fr":"Toute la série"}', 'counter', 3, 'automatic', 'level_objectives_completed'
from public.objectives where id = tests.obj(2, 1);
select is(app.objective_progress(:'pia', tests.obj(2, 11)), 2::bigint, 'level_objectives_completed counts the other completions');

-- Revoked completions no longer count
update public.objective_completions set revoked_at = now(), revoked_by = :'pia', revoke_reason = 'test'
where player_id = :'pia' and objective_id = tests.obj(2, 3);
select is(app.level_completed_count(:'pia', app.current_level(:'pia')), 1, 'revoked completions do not count');

-- Suspended players are not evaluated
select tests.create_user('sus@example.test') as sus \gset
update public.profiles set status = 'suspended' where id = :'sus';
select tests.visit(:'sus', 0);
select ok(not tests.done(:'sus', tests.obj(1, 2)), 'a suspended player makes no progress');

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
select tests.create_user('max@example.test') as max \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
update public.levels set active = false, position = 99 where position = 5;
update public.objectives set active = false where level_id = (select id from public.levels where position = 99);

select tests.login(:'max');
select is((select count(*)::int from public.levels), 4, 'levels_select: players see active levels only');
select is((select count(*)::int from public.objectives where level_id in (select id from public.levels)), 41,
  'objectives_select: players see active objectives');
select results_eq('select distinct player_id from public.objective_completions', array[:'max'::uuid],
  'objective_completions_select: players see their own completions only');
select ok((select count(*) = 0 from public.player_metrics where player_id = :'pia')
      and (select count(*) = 0 from public.player_levels where player_id = :'pia')
      and (select count(*) = 0 from public.objective_claims where player_id = :'pia'),
  'player_metrics_select, player_levels_select, objective_claims_select: not other players''');
select tests.login(:'max', 'aal1', false);
select is_empty('select 1 from public.objective_completions', 'an unverified session sees no progress');
select tests.login(:'sam', 'aal2');
select ok((select count(distinct player_id) >= 3 from public.objective_completions)
      and (select count(*) = 5 from public.levels), 'staff see every player''s progress and inactive levels');
select throws_ok($$ insert into public.objective_completions (player_id, objective_id, source)
                    values (auth.uid(), tests.obj(1, 5), 'staff') $$, '42501', null, 'nobody writes completions directly');

set local role postgres;
select ok(not has_function_privilege('authenticated', 'app.evaluate_player(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'app.bump_metric(uuid, text, bigint, boolean)', 'execute')
      and not has_function_privilege('authenticated', 'app.unlock_level(uuid, uuid)', 'execute'),
  'API users cannot run the engine directly');

select * from finish();
rollback;
