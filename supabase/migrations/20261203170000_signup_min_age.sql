-- Minimum account age at sign-up, from the accounts.min_age setting (task 3.5).
-- Players cannot edit their birthdate afterwards: profiles grants exclude the
-- column (see 20261203130000); only an admin RPC may correct it.

-- Age in whole years on the club's current date (Europe/Zurich).
create or replace function app.age_on_club_date(p_birthdate date, p_now timestamptz default now())
returns int
language sql
stable
set search_path = ''
as $$
  select extract(year from age((p_now at time zone 'Europe/Zurich')::date, p_birthdate))::int
$$;

create or replace function app.before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  meta jsonb := coalesce(event -> 'user' -> 'user_metadata', event -> 'user' -> 'raw_user_meta_data', '{}'::jsonb);
  birth date;
  min_age int := coalesce(app.setting_int('accounts.min_age'), 16);
begin
  if coalesce(btrim(meta ->> 'terms_version'), '') = '' or coalesce(btrim(meta ->> 'privacy_version'), '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'terms_not_accepted'));
  end if;
  if coalesce(btrim(meta ->> 'first_name'), '') = '' or coalesce(btrim(meta ->> 'last_name'), '') = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'name_required'));
  end if;
  begin
    birth := (meta ->> 'birthdate')::date;
  exception when others then
    birth := null;
  end;
  if birth is null or birth > current_date then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'birthdate_required'));
  end if;
  -- "underage:<n>" lets the app show the minimum age without reading settings.
  if app.age_on_club_date(birth) < min_age then
    return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'underage:' || min_age));
  end if;
  return '{}'::jsonb;
end;
$$;

revoke execute on function app.age_on_club_date(date, timestamptz) from public, anon;
grant execute on function app.age_on_club_date(date, timestamptz) to authenticated, service_role, supabase_auth_admin;
