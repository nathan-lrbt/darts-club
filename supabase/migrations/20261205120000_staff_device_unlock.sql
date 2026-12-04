-- Unlocking a staff tablet with a PIN, and the player card on it (task 4.10, first
-- part; design decision 18).
--
-- A tablet has no Supabase session, so the player-code check and the player card,
-- which used the signed-in staff member, move into internal functions that take the
-- acting staff member and the device. The staff functions keep their behaviour.

-- ---------------------------------------------------------------------------
-- Shared internals
-- ---------------------------------------------------------------------------

-- Checks a scanned player code (signature, validity, active player), with a rate limit
-- per caller: a staff member's own session, or a tablet.
create or replace function app.check_player_token(p_token text, p_rate_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  validity int := coalesce(app.setting_int('player_qr.validity_seconds'), 120);
  parts text[];
  player uuid;
  issued bigint;
  now_epoch bigint := floor(extract(epoch from now()))::bigint;
  nick text;
begin
  if not app.rate_limit(p_rate_key, 60, interval '1 minute') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  if p_token is null or p_token !~ '^dcp1\.[0-9a-f-]{36}\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  parts := string_to_array(p_token, '.');
  player := parts[2]::uuid;
  issued := parts[3]::bigint;

  if app.sign_player_token(player, issued) <> p_token then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  -- Valid from issue (5 s clock tolerance) until issue + validity.
  if issued > now_epoch + 5 or now_epoch - issued > validity then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  select nickname into nick from public.profiles where id = player and status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  return jsonb_build_object('ok', true, 'player_id', player, 'nickname', nick);
end;
$$;

create or replace function public.verify_player_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (app.is_staff() or app.session_verified()) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return app.check_player_token(p_token, 'verify_player_token:' || auth.uid());
end;
$$;

-- A player's bookings of the current club day.
create or replace function app.player_bookings_today(p_player uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'resource_name', r.name, 'starts_at', lower(b.period), 'ends_at', upper(b.period),
           'party_size', b.party_size, 'status', b.status) order by lower(b.period)), '[]')
  from public.bookings b join public.resources r on r.id = b.resource_id
  where b.player_id = p_player and b.status in ('confirmed', 'arrived', 'no_show')
    and app.visit_day(lower(b.period)) = app.visit_day()
$$;

create or replace function public.staff_player_bookings_today(p_player uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return app.player_bookings_today(p_player);
end;
$$;

-- The player card for a checked code. Each view is audited with who looked (and on
-- which device): it shows a name and an age.
create or replace function app.player_card(p_token text, p_actor uuid, p_device uuid, p_rate_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
  player uuid;
  p public.profiles;
  player_age int;
  today date := app.visit_day();
begin
  who := app.check_player_token(p_token, p_rate_key);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  player := (who ->> 'player_id')::uuid;
  select * into p from public.profiles where id = player;
  player_age := app.age_on_club_date(p.birthdate);

  perform audit.write('player.card_view', p_actor, p_device, player::text, null, null);

  return jsonb_build_object(
    'ok', true,
    'player', jsonb_build_object(
      'id', p.id, 'nickname', p.nickname, 'first_name', p.first_name, 'last_name', p.last_name,
      'avatar_path', p.avatar_path, 'age', player_age),
    'checked_in', exists (select 1 from public.visits where player_id = player and visit_day = today),
    'level', (select jsonb_build_object('position', l.position, 'name', l.name)
              from public.levels l where l.id = app.current_level(player)),
    'statuses', (
      select coalesce(jsonb_agg(r.title order by pr.granted_at), '[]'::jsonb)
      from public.player_rewards pr join public.rewards r on r.id = pr.reward_id
      where pr.player_id = player and r.type = 'status'),
    'vouchers', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', pr.id, 'title', r.title, 'description', r.description,
               'alcohol_category', r.alcohol_category, 'expires_at', pr.expires_at,
               'min_age', app.reward_min_age(r.alcohol_category),
               'redeemable', player_age >= app.reward_min_age(r.alcohol_category))
             order by pr.expires_at nulls last, pr.granted_at), '[]'::jsonb)
      from public.player_rewards pr join public.rewards r on r.id = pr.reward_id
      where pr.player_id = player and r.type = 'voucher' and pr.redeemed_at is null
        and (pr.expires_at is null or pr.expires_at > now())),
    'staff_objectives', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id, 'title', o.title, 'kind', o.kind, 'target', o.target,
               'progress', app.objective_progress(player, o.id), 'level', l.position)
             order by l.position, o.position), '[]'::jsonb)
      from public.objectives o join public.levels l on l.id = o.level_id
      where o.mode = 'staff' and app.objective_blocker(player, o.id, array['staff'], false) is null),
    'pending_claims', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', c.id, 'title', o.title, 'expires_at', c.expires_at)
             order by c.expires_at), '[]'::jsonb)
      from public.objective_claims c join public.objectives o on o.id = c.objective_id
      where c.player_id = player and c.kind = 'witnessed' and c.status = 'pending'
        and c.expires_at > now()));
end;
$$;

create or replace function public.staff_player_card(p_player_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return app.player_card(p_player_token, auth.uid(), null, 'verify_player_token:' || auth.uid());
end;
$$;

-- ---------------------------------------------------------------------------
-- Device functions (signed for the acting staff member)
-- ---------------------------------------------------------------------------

-- Checks a staff member's PIN on this tablet (lockouts and suspension: task 4.8). The
-- back-office server then opens a 60-second unlock window for that member.
create or replace function public.device_unlock(p_secret text, p_staff uuid, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller record;
  outcome text;
begin
  select * into caller from app.device_caller('device_unlock', p_secret, p_staff);
  if caller.problem is not null then
    return jsonb_build_object('error', caller.problem);
  end if;
  outcome := app.verify_staff_pin(p_staff, p_pin, caller.device_id);
  if outcome <> 'ok' then
    return jsonb_build_object('error', outcome);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- The player card on a tablet, read-only for now: attributed to the unlocked staff
-- member and the tablet, with the player's bookings of the day.
create or replace function public.device_player_card(p_secret text, p_staff uuid, p_player_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller record;
  card jsonb;
begin
  select * into caller from app.device_caller('device_player_card', p_secret, p_staff);
  if caller.problem is not null then
    return jsonb_build_object('ok', false, 'error', caller.problem);
  end if;
  if p_staff is null then
    return jsonb_build_object('ok', false, 'error', 'not_staff');
  end if;
  card := app.player_card(p_player_token, p_staff, caller.device_id,
                          'verify_player_token:device:' || caller.device_id);
  if not (card ->> 'ok')::boolean then
    return card;
  end if;
  return card || jsonb_build_object(
    'today_bookings', app.player_bookings_today((card -> 'player' ->> 'id')::uuid));
end;
$$;

revoke execute on function app.check_player_token(text, text), app.player_bookings_today(uuid),
  app.player_card(text, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.device_unlock(text, uuid, text),
  public.device_player_card(text, uuid, text) from public, authenticated;
grant execute on function public.device_unlock(text, uuid, text),
  public.device_player_card(text, uuid, text) to anon;
