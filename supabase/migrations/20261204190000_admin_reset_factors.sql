-- Admin reset of another account's authenticator apps (task 4.7).
--
-- Done in the database, like role changes: the factors and sessions are deleted in
-- one transaction with the audit entry, without an Edge Function holding the
-- service-role key. At the next sign-in the member has no factor, so the
-- back-office sends them to enrollment.

-- The per-factor audit trigger names who removed the factor: the admin during a
-- reset (set for this transaction only), otherwise the owner.
create or replace function app.mfa_factor_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid := coalesce(new.user_id, old.user_id);
  reset_by uuid := nullif(current_setting('app.factor_reset_by', true), '')::uuid;
  event text;
  fresh boolean;
begin
  if tg_op = 'UPDATE' and old.status::text <> 'verified' and new.status::text = 'verified' then
    event := 'mfa.factor_added';
  elsif tg_op = 'DELETE' and old.status::text = 'verified' then
    event := 'mfa.factor_removed';
  else
    return null;
  end if;
  begin
    select exists (
      select 1 from auth.sessions s
      where s.user_id = coalesce(reset_by, owner)
        and app.recent_auth_at(s.id) > now() - interval '5 minutes')
    into fresh;
    perform audit.write(event, coalesce(reset_by, owner), null, owner::text, null,
      jsonb_build_object('factor_type', coalesce(new.factor_type, old.factor_type)::text,
                         'friendly_name', coalesce(new.friendly_name, old.friendly_name),
                         'recent_reauth', fresh,
                         'admin_reset', reset_by is not null), 'security');
  exception when others then
    raise warning 'mfa_factor_audit failed: %', sqlerrm;
  end;
  return null;
end;
$$;

create or replace function public.admin_reset_factors(p_user uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed int;
begin
  perform app.require_admin();
  perform app.require_recent_auth();
  if nullif(btrim(p_reason), '') is null then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- An admin's own apps are managed from their security page, which keeps the last one.
  if p_user = auth.uid() then
    raise exception 'cannot_reset_self' using errcode = '22023';
  end if;
  perform 1 from public.profiles where id = p_user for update;
  if not found then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  perform set_config('app.factor_reset_by', auth.uid()::text, true);
  delete from auth.mfa_factors where user_id = p_user;
  get diagnostics removed = row_count;
  perform set_config('app.factor_reset_by', '', true);

  -- Signed out everywhere; a fresh start for the code attempt limit.
  delete from auth.sessions where user_id = p_user;
  delete from public.mfa_failures where user_id = p_user;
  perform audit.write('mfa.factors_reset', auth.uid(), null, p_user::text, null,
                      jsonb_build_object('factors_removed', removed, 'reason', btrim(p_reason)),
                      'security');
  return jsonb_build_object('factors_removed', removed);
end;
$$;
revoke execute on function public.admin_reset_factors(uuid, text) from public, anon;
grant execute on function public.admin_reset_factors(uuid, text) to authenticated;

-- Break-glass (docs/security/break-glass.md): when no admin can sign in, the owner
-- runs this from the Supabase dashboard's SQL editor. It is not reachable through
-- the API: only the database owner can call it. It also lifts a lockout suspension.
create or replace function app.break_glass_reset_factors(p_email text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  member uuid;
  member_role public.user_role;
  removed int;
  reactivated boolean;
begin
  if nullif(btrim(p_note), '') is null then
    raise exception 'note_required' using errcode = '22023';
  end if;
  select u.id, p.role into member, member_role
  from auth.users u join public.profiles p on p.id = u.id
  where lower(u.email) = lower(btrim(p_email));
  if member is null then
    raise exception 'user_not_found' using errcode = '22023';
  end if;
  if member_role <> 'admin' then
    raise exception 'not_an_admin' using errcode = '22023';
  end if;

  delete from auth.mfa_factors where user_id = member;
  get diagnostics removed = row_count;
  delete from auth.sessions where user_id = member;
  delete from public.mfa_failures where user_id = member;
  update public.profiles set status = 'active' where id = member and status = 'suspended';
  reactivated := found;
  perform audit.write('mfa.break_glass', null, null, member::text, null,
                      jsonb_build_object('factors_removed', removed, 'reactivated', reactivated,
                                         'note', btrim(p_note), 'db_user', session_user),
                      'security');
  return jsonb_build_object('factors_removed', removed, 'reactivated', reactivated);
end;
$$;
revoke execute on function app.break_glass_reset_factors(text, text) from public, anon, authenticated, service_role;
