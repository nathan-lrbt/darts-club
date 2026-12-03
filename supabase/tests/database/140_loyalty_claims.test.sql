-- Loyalty claims: self-declared, witnessed, staff validation, override, revocation (task 8.4).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(63);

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
create function tests.visit(p_player uuid) returns void language sql as $$
  insert into public.visits (player_id, visit_day, method) values (p_player, app.visit_day(), 'self')
$$;
create function tests.obj(p_level int, p_pos int) returns uuid language sql as $$
  select o.id from public.objectives o join public.levels l on l.id = o.level_id
  where l.position = p_level and o.position = p_pos and l.active and o.active
$$;
create function tests.add_objective(p_level int, p_pos int, p_mode text, p_target int default 1)
returns uuid language sql as $$
  insert into public.objectives (level_id, position, title, kind, target, mode)
  select id, p_pos, jsonb_build_object('fr', 'Test ' || p_pos), case when p_target > 1 then 'counter' else 'one_off' end,
         p_target, p_mode
  from public.levels where position = p_level and active
  returning id
$$;
create function tests.completion(p_player uuid, p_objective uuid) returns public.objective_completions
language sql as $$
  select * from public.objective_completions where player_id = p_player and objective_id = p_objective
  order by completed_at desc, revoked_at nulls first limit 1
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
select tests.create_user('max@example.test') as max \gset
select tests.create_user('lou@example.test') as lou \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('ada@example.test', 'admin') as ada \gset

-- Extra Rookie objectives for each mode, and a self-declared one in the locked level 2.
select tests.add_objective(1, 11, 'self_declared', 5) as self_counter \gset
select tests.add_objective(1, 12, 'witnessed') as witnessed \gset
select tests.add_objective(1, 13, 'staff', 3) as staff_counter \gset
select tests.add_objective(1, 14, 'witnessed') as witnessed2 \gset
select tests.add_objective(1, 15, 'staff') as staff_one \gset
select tests.add_objective(1, 16, 'staff') as staff_one2 \gset
select tests.add_objective(2, 11, 'self_declared') as locked_self \gset
update public.settings set value = '2' where key = 'loyalty.self_declared_per_day';

-- ---------------------------------------------------------------------------
-- Self-declared
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select is(public.claim_self_declared(tests.obj(1, 5)) ->> 'completed', 'true',
  'claim_self_declared: "I did it" completes a self-declared objective');
select is((tests.completion(:'pia', tests.obj(1, 5))).source, 'self_declared', 'with source self_declared');
select is(public.claim_self_declared(tests.obj(1, 5)) ->> 'error', 'already_completed', 'it cannot be claimed twice');
select is(public.claim_self_declared(:'self_counter') - 'target',
  '{"ok": true, "completed": false, "progress": 1}'::jsonb, 'a self-declared counter advances by one per claim');
select is(public.claim_self_declared(:'self_counter') ->> 'error', 'daily_limit',
  'the daily limit refuses a claim beyond it ("come back tomorrow")');
select is(public.claim_self_declared(tests.obj(1, 3)) ->> 'error', 'wrong_mode', 'automatic objectives cannot be claimed');
select is(public.claim_self_declared(:'locked_self') ->> 'error', 'level_locked', 'objectives of a locked level cannot be claimed');
select is(public.claim_self_declared(gen_random_uuid()) ->> 'error', 'not_found', 'unknown objectives are refused');
select tests.login(:'pia', 'aal1', false);
select throws_ok(format('select public.claim_self_declared(%L)', tests.obj(1, 5)), '42501', 'not_authorized',
  'an unverified session cannot claim');

-- ---------------------------------------------------------------------------
-- Witnessed
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select is(public.request_witness(:'witnessed') ->> 'error', 'not_checked_in', 'request_witness: the claimant must be checked in');
set local role postgres;
select tests.visit(:'pia');
select tests.visit(:'max');
select app.sign_player_token(:'pia', floor(extract(epoch from now()))::bigint) as pia_qr \gset

select tests.login(:'pia');
select public.request_witness(:'witnessed') ->> 'claim_id' as claim \gset
select ok(:'claim' is not null, 'request_witness: a checked-in player opens a request');
select is(public.request_witness(:'witnessed') ->> 'claim_id', :'claim', 'tapping again returns the pending request');
select is(public.request_witness(tests.obj(1, 5)) ->> 'error', 'wrong_mode', 'only witnessed objectives take a witness request');
select is(public.witness_lookup(:'pia_qr') ->> 'error', 'own_claim', 'witness_lookup: a player cannot witness themselves');
select is(public.witness_confirm(:'claim') ->> 'error', 'own_claim', 'witness_confirm: nor confirm their own claim');

select tests.login(:'lou');
select is(public.witness_lookup(:'pia_qr') ->> 'error', 'not_checked_in', 'a witness not checked in today cannot look up claims');
select is(public.witness_confirm(:'claim') ->> 'error', 'not_checked_in', 'nor confirm them');

select tests.login(:'max');
select is(public.witness_lookup('dcp1.bad') ->> 'error', 'invalid', 'an invalid QR code is refused');
select is(jsonb_array_length(public.witness_lookup(:'pia_qr') -> 'claims'), 1, 'the witness sees the pending claim');
select is(public.witness_lookup(:'pia_qr') -> 'claims' -> 0 ->> 'objective_id', :'witnessed', 'for the right objective');
select is(public.witness_confirm(gen_random_uuid()) ->> 'error', 'not_found', 'unknown claims are refused');
select is(public.witness_confirm(:'claim') ->> 'completed', 'true', 'a checked-in witness confirms the claim');
set local role postgres;
select is((tests.completion(:'pia', :'witnessed')).source, 'witnessed', 'the objective completes with source witnessed');
select is((tests.completion(:'pia', :'witnessed')).witness_id, :'max'::uuid, 'and the witness is recorded');
select tests.login(:'max');
select is(public.witness_confirm(:'claim') ->> 'error', 'already_confirmed', 'a claim is confirmed only once');

-- Expiry after 15 minutes
select tests.login(:'pia');
select public.request_witness(:'witnessed2') ->> 'claim_id' as claim2 \gset
set local role postgres;
select is((select expires_at - created_at from public.objective_claims where id = :'claim2'), interval '15 minutes',
  'requests expire after 15 minutes');
update public.objective_claims set expires_at = now() - interval '1 second' where id = :'claim2';
select tests.login(:'max');
select is(public.witness_confirm(:'claim2') ->> 'error', 'expired', 'an expired request cannot be confirmed');
select is(jsonb_array_length(public.witness_lookup(:'pia_qr') -> 'claims'), 0, 'and no longer appears in the lookup');

-- At most 5 confirmations per witness per day
set local role postgres;
insert into public.objective_claims (player_id, objective_id, kind, status, witness_id, confirmed_at)
select :'lou', :'witnessed', 'witnessed', 'confirmed', :'max', now() from generate_series(1, 4);
select tests.login(:'pia');
select public.request_witness(:'witnessed2') ->> 'claim_id' as claim3 \gset
select ok(:'claim3' <> :'claim2', 'a new request replaces the expired one');
select tests.login(:'max');
select is(public.witness_confirm(:'claim3') ->> 'error', 'witness_limit', 'a 6th confirmation in one day is refused');

-- The claimant must still be checked in
set local role postgres;
select tests.visit(:'lou');
delete from public.visits where player_id = :'pia';
select tests.login(:'lou');
select is(public.witness_confirm(:'claim3') ->> 'error', 'claimant_not_checked_in', 'the claimant must be checked in too');

-- ---------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------
set local role postgres;
select app.sign_player_token(:'pia', floor(extract(epoch from now()))::bigint) as pia_qr \gset
select tests.login(:'pia');
select throws_ok(format('select public.staff_validate(%L, %L)', :'pia_qr', :'staff_one'), '42501', 'not_authorized',
  'a player calling staff_validate for themselves is refused');
select throws_ok(format('select public.staff_increment(%L, %L)', :'pia_qr', :'staff_counter'), '42501', 'not_authorized',
  'a player calling staff_increment is refused');
select tests.login(:'sam', 'aal1');
select throws_ok(format('select public.staff_validate(%L, %L)', :'pia_qr', :'staff_one'), '42501', 'not_authorized',
  'staff without their authenticator step (aal1) are refused');

select tests.login(:'sam', 'aal2');
select is(public.staff_validate('dcp1.bad', :'staff_one') ->> 'error', 'invalid', 'staff_validate: an invalid QR code is refused');
select is(public.staff_validate(:'pia_qr', tests.obj(5, 10)) ->> 'error', 'level_locked', 'the Legend title needs the Legend level');
select is(public.staff_validate(:'pia_qr', tests.obj(1, 3)) ->> 'error', 'wrong_mode', 'staff_validate only covers staff objectives');
select is(public.staff_validate(:'pia_qr', :'staff_one') ->> 'completed', 'true', 'staff validate a staff objective');
set local role postgres;
select ok((tests.completion(:'pia', :'staff_one')).source = 'staff'
      and (tests.completion(:'pia', :'staff_one')).validated_by = :'sam'::uuid,
  'with source staff and the staff member recorded');
select tests.login(:'sam', 'aal2');
select is(public.staff_increment(:'pia_qr', :'staff_counter', 2) - 'target',
  '{"ok": true, "completed": false, "progress": 2}'::jsonb, 'staff_increment: staff advance a counter');
select is(public.staff_increment(:'pia_qr', :'staff_counter') ->> 'completed', 'true', 'reaching the target completes it');
select is(public.staff_increment(:'pia_qr', :'staff_counter', 0) ->> 'error', 'invalid_amount', 'amounts are 1 to 100');
select is(public.staff_increment(:'pia_qr', :'staff_one2') ->> 'error', 'not_counter', 'one-off objectives are validated, not incremented');

-- Override
select tests.login(:'pia');
select throws_ok(format('select public.staff_override(%L, %L, %L)', :'pia', tests.obj(1, 3), 'x'), '42501', 'not_authorized',
  'players cannot override');
select tests.login(:'sam', 'aal2');
select is(public.staff_override(:'pia', tests.obj(1, 3), '  ') ->> 'error', 'reason_required', 'staff_override: a reason is required');
select is(public.staff_override(gen_random_uuid(), tests.obj(1, 3), 'x') ->> 'error', 'player_not_found', 'unknown players are refused');
set local role postgres;
update public.levels set unlock_threshold = app.level_completed_count(:'pia', id) + 1 where position = 1 and active;
select tests.login(:'sam', 'aal2');
select is(public.staff_override(:'pia', tests.obj(1, 3), 'Scorer offline') -> 'level_unlocked' ->> 'position', '2',
  'staff complete an automatic objective, and reaching the threshold unlocks the next level');
set local role postgres;
select is((tests.completion(:'pia', tests.obj(1, 3))).source, 'staff_override', 'with source staff_override');
select ok(exists (select 1 from audit.entries where event = 'objective.override' and target = :'pia'
                  and after ->> 'reason' = 'Scorer offline'), 'and the override is audited with its reason');

-- ---------------------------------------------------------------------------
-- Revocation (admins only)
-- ---------------------------------------------------------------------------
select (tests.completion(:'pia', tests.obj(1, 5))).id as self_completion \gset
select tests.login(:'sam', 'aal2');
select throws_ok(format('select public.revoke_completion(%L, %L)', :'self_completion', 'x'), '42501', 'not_authorized',
  'revoke_completion: staff cannot revoke');
select tests.login(:'ada', 'aal2');
select is(public.revoke_completion(:'self_completion', '') ->> 'error', 'reason_required', 'a reason is required');
select is(public.revoke_completion(:'self_completion', 'not confirmed') ->> 'ok', 'true', 'an admin revokes a completion');
select is(public.revoke_completion(:'self_completion', 'again') ->> 'error', 'not_found', 'a revoked completion cannot be revoked again');
select tests.login(:'pia');
select is((select revoke_reason from public.objective_completions where id = :'self_completion'), 'not confirmed',
  'the player sees the reason');
select is((select position from public.levels where id = app_current_level_for_test.id), 2, 'the player keeps their level')
from (select l.id from public.player_levels pl join public.levels l on l.id = pl.level_id
      where pl.player_id = :'pia' order by l.position desc limit 1) as app_current_level_for_test;
select is(public.claim_self_declared(tests.obj(1, 5)) ->> 'error', 'revoked', 'the player cannot claim a revoked objective again');
set local role postgres;
select ok(exists (select 1 from audit.entries where event = 'objective.revoke' and target = :'pia'),
  'revocations are audited');

-- A revoked automatic objective stays revoked; staff can restore it
update public.objective_completions set revoked_at = now(), revoked_by = :'ada', revoke_reason = 'test'
where player_id = :'pia' and objective_id = tests.obj(1, 2);
select tests.visit(:'pia');
select is((select count(*)::int from public.objective_completions
           where player_id = :'pia' and objective_id = tests.obj(1, 2) and revoked_at is null), 0,
  'a revoked automatic objective is not completed again automatically');
select tests.login(:'sam', 'aal2');
select is(public.staff_override(:'pia', tests.obj(1, 5), 'checked with the player') ->> 'completed', 'true',
  'staff can complete a revoked objective again');

-- Internal helpers, called directly
set local role postgres;
select is(app.objective_blocker(:'lou', tests.obj(1, 5), array['self_declared'], true), null,
  'objective_blocker: null when the objective can be completed');
select lives_ok(format('select app.lock_player_loyalty(%L)', :'lou'), 'lock_player_loyalty: takes the per-player lock');
select is(app.progress_objective(:'lou', :'self_counter', 5, 'staff_override', :'sam', null) ->> 'completed', 'true',
  'progress_objective: a counter completes once its target is reached');

select ok(not has_function_privilege('anon', 'public.claim_self_declared(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.witness_confirm(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.revoke_completion(uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'app.complete_objective(uuid, uuid, text, uuid, uuid)', 'execute'),
  'anonymous callers have no access, and API users cannot complete objectives directly');

select * from finish();
rollback;
