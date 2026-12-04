-- Profile editing and avatars (task 3.7): what a player may change on their own
-- profile, never on someone else's, and who may write and read avatar files.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(29);

create schema tests;
create function tests.create_user(p_email text) returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          jsonb_build_object('first_name', 'Pia', 'last_name', 'Muster', 'birthdate', '2000-01-01',
                             'terms_version', 't', 'privacy_version', 'p'), now());
  return uid;
end $$;
-- A player session; p_verified false: the new-device code was not entered yet.
create function tests.login(uid uuid, p_verified boolean default true) returns void language plpgsql as $$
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
create function tests.anon() returns void language plpgsql as $$
begin
  set local role postgres;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
end $$;
grant usage on schema tests to authenticated, anon;
grant execute on all functions in schema tests to authenticated, anon;

select tests.create_user('pia@example.test') as pia \gset
select tests.create_user('sam@example.test') as sam \gset
update public.profiles set nickname = 'samdarts', phone = '+41 79 000 00 00' where id = :'sam';
-- Storage refuses plain SQL deletes unless this is set (its API sets it).
set local storage.allow_delete_query = 'true';

-- ---------------------------------------------------------------------------
-- Bucket
-- ---------------------------------------------------------------------------
select is((select public from storage.buckets where id = 'avatars'), false, 'the avatar bucket is private');
select is((select file_size_limit from storage.buckets where id = 'avatars'), 1048576::bigint,
  'avatars are limited to 1 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'avatars'),
  array['image/jpeg', 'image/png', 'image/webp'], 'avatars are images only');

-- ---------------------------------------------------------------------------
-- Path rule
-- ---------------------------------------------------------------------------
select ok(app.is_own_avatar_path(:'pia', :'pia' || '/a1_B-2.jpg'), 'a file in the own folder is accepted');
select ok(not app.is_own_avatar_path(:'pia', :'sam' || '/a.jpg'), 'another player''s folder is refused');
select ok(not app.is_own_avatar_path(:'pia', :'pia' || '/../x.jpg'), 'a path escaping the folder is refused');
select ok(not app.is_own_avatar_path(:'pia', :'pia' || '/a.gif'), 'other extensions are refused');
select ok(not app.is_own_avatar_path(null, :'pia' || '/a.jpg'), 'no caller, no path');

-- ---------------------------------------------------------------------------
-- Profile editing
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select lives_ok(format($$update public.profiles
  set first_name = 'Pia-Maria', last_name = 'Muster', nickname = 'piaM', phone = '+41 79 123 45 67',
      language = 'en', avatar_path = %L where id = %L$$, :'pia' || '/a1.jpg', :'pia'),
  'a player edits their names, nickname, phone, language and avatar');
select results_eq(format($$select first_name, nickname, phone, language, avatar_path
  from public.profiles where id = %L$$, :'pia'),
  format($$values ('Pia-Maria'::text, 'piaM'::text, '+41 79 123 45 67'::text, 'en'::text, %L::text)$$,
         :'pia' || '/a1.jpg'),
  'the changes are saved');
select throws_ok(format($$update public.profiles set avatar_path = %L where id = %L$$, :'sam' || '/a.jpg', :'pia'),
  '23514', null, 'the avatar cannot point to another player''s file');
select throws_ok(format($$update public.profiles set nickname = '<b>' where id = %L$$, :'pia'),
  '23514', null, 'an invalid nickname is refused');
select throws_ok(format($$update public.profiles set nickname = 'SAMDARTS' where id = %L$$, :'pia'),
  '23505', null, 'a nickname already taken (in any case) is refused');
select throws_ok(format($$update public.profiles set birthdate = '1990-01-01' where id = %L$$, :'pia'),
  '42501', null, 'a player cannot change their birthdate');
select throws_ok(format($$update public.profiles set role = 'admin' where id = %L$$, :'pia'),
  '42501', null, 'a player cannot change their role');
select throws_ok(format($$update public.profiles set status = 'active', terms_version = 'x' where id = %L$$, :'pia'),
  '42501', null, 'a player cannot change their status or accepted terms');
with u as (update public.profiles set nickname = 'hacked' where id = :'sam' returning 1)
select is(count(*)::int, 0, 'a player cannot edit another player''s profile') from u;

select tests.login(:'pia', false);
with u as (update public.profiles set nickname = 'notyet' where id = :'pia' returning 1)
select is(count(*)::int, 0, 'an unverified session cannot edit the profile') from u;

set local role postgres;
select results_eq(format($$select nickname from public.profiles where id in (%L, %L) order by first_name$$, :'pia', :'sam'),
  $$values ('samdarts'::text), ('piaM'::text)$$, 'nothing else changed');

-- ---------------------------------------------------------------------------
-- Avatar files
-- ---------------------------------------------------------------------------
select tests.login(:'pia');
select lives_ok(format($$insert into storage.objects (bucket_id, name, owner_id) values ('avatars', %L, %L)$$,
  :'pia' || '/a1.jpg', :'pia'), 'a player uploads into their own folder');
select throws_ok(format($$insert into storage.objects (bucket_id, name, owner_id) values ('avatars', %L, %L)$$,
  :'sam' || '/a1.jpg', :'pia'), '42501', null, 'a player cannot upload into another player''s folder');
select throws_ok(format($$insert into storage.objects (bucket_id, name, owner_id) values ('avatars', %L, %L)$$,
  :'pia' || '/sub/a1.jpg', :'pia'), '42501', null, 'nor anywhere else than directly in their folder');
with u as (update storage.objects set name = :'pia' || '/a2.jpg'
                      where bucket_id = 'avatars' and name = :'pia' || '/a1.jpg' returning 1)
select is(count(*)::int, 0, 'avatar files cannot be overwritten or moved') from u;

select tests.login(:'pia', false);
select throws_ok(format($$insert into storage.objects (bucket_id, name, owner_id) values ('avatars', %L, %L)$$,
  :'pia' || '/a3.jpg', :'pia'), '42501', null, 'an unverified session cannot upload');
select is((select count(*)::int from storage.objects where bucket_id = 'avatars' and name like :'pia' || '/%'), 0,
  'an unverified session reads no avatar');

select tests.anon();
select is((select count(*)::int from storage.objects where bucket_id = 'avatars' and name like :'pia' || '/%'), 0,
  'anonymous callers read no avatar');

select tests.login(:'sam');
select is((select count(*)::int from storage.objects where bucket_id = 'avatars' and name like :'pia' || '/%'), 1,
  'another verified player can read the avatar (shown with the nickname)');
with d as (delete from storage.objects where bucket_id = 'avatars' and name = :'pia' || '/a1.jpg' returning 1)
select is(count(*)::int, 0, 'a player cannot delete another player''s avatar') from d;

select tests.login(:'pia');
with d as (delete from storage.objects where bucket_id = 'avatars' and name = :'pia' || '/a1.jpg' returning 1)
select is(count(*)::int, 1, 'a player deletes their own avatar') from d;

select * from finish();
rollback;
