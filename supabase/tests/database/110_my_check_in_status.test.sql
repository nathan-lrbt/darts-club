-- my_check_in_status (task 6.3).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

create function pg_temp.login(uid uuid, p_verified boolean) returns void language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  set local role postgres;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, 'aal1');
  if p_verified then
    insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1',
    'session_id', sid, 'app_role', 'player', 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
grant execute on function pg_temp.login(uuid, boolean) to authenticated;

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'pia@example.test', '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());

select pg_temp.login('11111111-1111-1111-1111-111111111111', true);
select is((public.my_check_in_status() ->> 'checked_in')::boolean, false, 'my_check_in_status: not checked in yet');
set local role postgres;
insert into public.visits (player_id, visit_day, method) values ('11111111-1111-1111-1111-111111111111', app.visit_day(), 'self');
select pg_temp.login('11111111-1111-1111-1111-111111111111', true);
select results_eq($$ select (s ->> 'checked_in')::boolean, (s ->> 'visit_day')::date from public.my_check_in_status() s $$,
  $$ select true, app.visit_day() $$, 'my_check_in_status: checked in on the current visit day');
select pg_temp.login('11111111-1111-1111-1111-111111111111', false);
select throws_ok($$ select public.my_check_in_status() $$, '42501', 'not_authorized', 'an unverified session is refused');
set local role postgres;
set local role anon;
select throws_ok($$ select public.my_check_in_status() $$, '42501', null, 'anonymous callers are refused');

select * from finish();
rollback;
