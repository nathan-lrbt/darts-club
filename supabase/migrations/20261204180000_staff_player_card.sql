-- Staff player card (admin-console "Scan-first player screen", task 15.2).
-- Staff scan a player's personal QR code and get everything they can act on in one
-- call: who the player is, today's check-in, statuses, vouchers, staff-validated
-- objectives and pending witness requests. The actions themselves stay in their own
-- RPCs (staff_check_in, staff_validate, staff_increment, redeem_reward), which each
-- verify the token again. Bookings join the card with the booking tasks (10.x).

create or replace function public.staff_player_card(p_player_token text)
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
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  player := (who ->> 'player_id')::uuid;
  select * into p from public.profiles where id = player;
  player_age := app.age_on_club_date(p.birthdate);

  -- Staff see personal data (name, age): every view is recorded.
  perform audit.write('player.card_view', auth.uid(), null, player::text, null, null);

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

revoke execute on function public.staff_player_card(text) from public, anon;
grant execute on function public.staff_player_card(text) to authenticated;
