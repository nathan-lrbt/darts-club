-- Minimum account age at sign-up (task 3.5).
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

create function pg_temp.signup(p_birthdate date) returns jsonb language sql as $$
  select app.before_user_created(jsonb_build_object('user', jsonb_build_object('user_metadata', jsonb_build_object(
    'first_name', 'A', 'last_name', 'B', 'birthdate', p_birthdate::text,
    'terms_version', 't', 'privacy_version', 'p'))))
$$;

-- app.age_on_club_date counts whole years on the Zurich date.
select is(app.age_on_club_date('2010-12-04', '2026-12-03 23:30:00+00'), 16,
  'age_on_club_date: 23:30 UTC is already 00:30 on the 4th in Zurich, so the birthday counts');
select is(app.age_on_club_date('2010-12-04', '2026-12-03 12:00:00+00'), 15,
  'age_on_club_date: the day before the birthday');

-- Defaults: minimum age 16.
select is(pg_temp.signup(((now() at time zone 'Europe/Zurich')::date - interval '15 years')::date) #>> '{error,message}',
  'underage:16', 'a 15-year-old is refused with the minimum age');
select is(pg_temp.signup(((now() at time zone 'Europe/Zurich')::date - interval '16 years' + interval '1 day')::date) #>> '{error,message}',
  'underage:16', 'one day before the 16th birthday is refused');
select is(pg_temp.signup(((now() at time zone 'Europe/Zurich')::date - interval '16 years')::date),
  '{}'::jsonb, 'a 16-year-old (birthday today) is accepted');

-- The admin-editable setting is used.
update public.settings set value = '18' where key = 'accounts.min_age';
select is(pg_temp.signup(((now() at time zone 'Europe/Zurich')::date - interval '17 years')::date) #>> '{error,message}',
  'underage:18', 'a raised minimum age applies to new sign-ups');

-- Birthdate cannot be edited by players (column privilege), only by the server.
select ok(not has_column_privilege('authenticated', 'public.profiles', 'birthdate', 'update'),
  'players cannot update their birthdate');
select ok(has_function_privilege('supabase_auth_admin', 'app.setting_int(text)', 'execute'),
  'the sign-up hook can read the minimum age setting');

select * from finish();
rollback;
