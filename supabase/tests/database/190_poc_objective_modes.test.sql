-- Interim validation modes for the POC (migration 20261204170000_poc_objective_modes):
-- objectives whose data comes from features built after the POC are validated by
-- people until then, so players can progress through every level.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

create schema tests;
create function tests.create_user(p_email text) returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
  return uid;
end $$;
create function tests.login(uid uuid) returns void language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  set local role postgres;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, 'aal1');
  insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', 'aal1', 'session_id', sid, 'app_role', 'player', 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.obj(p_level int, p_pos int) returns public.objectives language sql as $$
  select o.* from public.objectives o join public.levels l on l.id = o.level_id
  where l.position = p_level and o.position = p_pos and l.active and o.active
$$;
grant usage on schema tests to authenticated;
grant execute on all functions in schema tests to authenticated;

select results_eq(
  $$ select distinct metric from public.objectives where mode = 'automatic' order by 1 $$,
  $$ values ('account_created'), ('visits') $$,
  'only visits and account creation stay automatic');
select results_eq(
  $$ select o.position from public.objectives o join public.levels l on l.id = o.level_id
     where l.position = 1 and o.mode = 'automatic' order by 1 $$,
  $$ values (1), (2), (9) $$,
  'Rookie: account, first visit and second visit are automatic');
select is((select count(*)::int from public.objectives where mode <> 'automatic' and metric is not null), 0,
  'manual objectives have no metric');

-- Score feats: witnessed, counters kept (each witness confirms one).
select is((select concat_ws(' ', mode, kind, target) from tests.obj(1, 4)),
  'witnessed counter 3', '"Score 20+ three times" is a witnessed counter of 3');
select is((tests.obj(2, 10)).mode, 'witnessed', '"3 good rounds in a row" is witnessed');
select is((tests.obj(4, 10)).mode, 'witnessed', '"Beat your personal best twice" is witnessed');

-- Games, lanes, play time: self-declared; play time is one claim, not minutes.
select is((tests.obj(1, 3)).mode, 'self_declared', '"Play your first game" is self-declared');
select is((tests.obj(3, 7)).mode, 'self_declared', '"Play on both lane types" is self-declared');
select is((select concat_ws(' ', mode, kind, target) from tests.obj(2, 7)),
  'self_declared one_off 1', '"Play 2 hours in total" is one self-declared claim');

-- Training, tournaments, challenges, referrals: staff.
select results_eq(
  $$ select l.position, o.position, o.kind, o.target from public.objectives o
     join public.levels l on l.id = o.level_id
     where o.mode = 'staff' and l.position in (1, 2, 5) order by 1, 2 $$,
  $$ values (1, 10, 'one_off', 1), (2, 8, 'one_off', 1), (2, 9, 'one_off', 1),
            (5, 7, 'counter', 10), (5, 8, 'one_off', 1), (5, 9, 'counter', 25), (5, 10, 'one_off', 1) $$,
  'training, tournaments, club challenges and referrals are validated by staff');

-- A player can now claim what used to need game scoring.
select tests.create_user('pia@example.test') as pia \gset
select tests.login(:'pia');
select is(public.claim_self_declared((tests.obj(1, 3)).id) ->> 'completed', 'true',
  'a player declares their first game');
select is(public.claim_self_declared((tests.obj(1, 6)).id) ->> 'completed', 'true',
  '"Play 30 minutes" completes in one claim');

select * from finish();
rollback;
