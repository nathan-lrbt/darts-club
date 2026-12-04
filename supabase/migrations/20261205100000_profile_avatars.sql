-- Profile editing and avatars (task 3.7; user-accounts "Player profile",
-- access-control "Player permissions").
--
-- What players may edit on their own profile is already settled in
-- 20261203130000_profiles_roles_access.sql: a column grant (names, nickname, avatar,
-- phone, language; never birthdate, role, status or terms) and an RLS policy limited
-- to the owner's verified session. This migration adds the avatar storage.
--
-- Avatars live in a private bucket, one folder per player: "<player id>/<name>.jpg".
-- - A player uploads and deletes only in their own folder, from a verified session.
-- - Any verified session may read avatars: other players see nicknames and avatars
--   (player_directory) and staff see them on the player card. Anonymous callers and
--   unverified sessions see none. The apps show them through short-lived signed URLs.
-- - No update policy: a new picture is a new file (no overwrite, no move), the old one
--   is deleted by the app after the profile points to the new one.
-- - profiles.avatar_path may only point into the player's own folder.

-- ---------------------------------------------------------------------------
-- Bucket
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- Object path rule, shared by the storage policies and the profile check
-- ---------------------------------------------------------------------------
create or replace function app.is_own_avatar_path(p_owner uuid, p_path text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_owner is not null
     and p_path is not null
     and p_path ~ ('^' || p_owner::text || '/[A-Za-z0-9_-]{1,64}\.(jpg|png|webp)$')
$$;
revoke execute on function app.is_own_avatar_path(uuid, text) from public;
grant execute on function app.is_own_avatar_path(uuid, text) to authenticated, service_role;

alter table public.profiles
  add constraint profiles_avatar_path_own_folder
  check (avatar_path is null or app.is_own_avatar_path(id, avatar_path));

-- ---------------------------------------------------------------------------
-- Storage policies
-- ---------------------------------------------------------------------------
create policy avatars_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and app.is_own_avatar_path((select auth.uid()), name)
    and (select app.session_verified())
  );

create policy avatars_select_verified on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (select app.session_verified()));

create policy avatars_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'avatars'
    and app.is_own_avatar_path((select auth.uid()), name)
    and (select app.session_verified())
  );
