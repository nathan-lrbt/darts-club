-- Actions from the player card on a staff tablet, each confirmed with the acting staff
-- member's PIN (task 4.10, second part; design decision 18).
--
-- Validating, counting and redeeming move into internal functions that take the acting
-- staff member (and, for the audit log, the device). The staff functions keep their
-- behaviour; device_card_action adds the signature, the PIN and the tablet.

-- ---------------------------------------------------------------------------
-- Shared internals
-- ---------------------------------------------------------------------------

create or replace function app.card_validate(p_player uuid, p_objective uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  blocker text;
begin
  perform app.lock_player_loyalty(p_player);
  blocker := app.objective_blocker(p_player, p_objective, array['staff'], false);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  return app.complete_objective(p_player, p_objective, 'staff', p_actor, null);
end;
$$;

create or replace function app.card_increment(p_player uuid, p_objective uuid, p_amount int, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  blocker text;
begin
  if p_amount is null or p_amount not between 1 and 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_amount');
  end if;
  perform app.lock_player_loyalty(p_player);
  blocker := app.objective_blocker(p_player, p_objective, array['staff'], false);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  if (select kind from public.objectives where id = p_objective) <> 'counter' then
    return jsonb_build_object('ok', false, 'error', 'not_counter');
  end if;
  return app.progress_objective(p_player, p_objective, p_amount, 'staff', p_actor, null);
end;
$$;

-- Redeems one of the player's vouchers, once, if not expired and allowed at their age.
create or replace function app.redeem_voucher(p_player uuid, p_player_reward uuid, p_actor uuid, p_device uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pr public.player_rewards;
  r public.rewards;
  min_age int;
  player_age int;
begin
  select * into pr from public.player_rewards where id = p_player_reward and player_id = p_player for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into r from public.rewards where id = pr.reward_id;
  if r.type <> 'voucher' then
    return jsonb_build_object('ok', false, 'error', 'not_voucher');
  end if;
  if pr.redeemed_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_redeemed', 'redeemed_at', pr.redeemed_at);
  end if;
  if pr.expires_at is not null and pr.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  min_age := app.reward_min_age(r.alcohol_category);
  select app.age_on_club_date(birthdate) into player_age from public.profiles where id = p_player;
  if player_age < min_age then
    return jsonb_build_object('ok', false, 'error', 'under_age', 'min_age', min_age, 'age', player_age);
  end if;
  update public.player_rewards set redeemed_at = now(), redeemed_by = p_actor where id = pr.id;
  perform audit.write('reward.redeem', p_actor, p_device, p_player::text, null,
                      jsonb_build_object('player_reward_id', pr.id, 'reward_id', r.id));
  return jsonb_build_object('ok', true, 'redeemed_at', now());
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff functions, unchanged behaviour
-- ---------------------------------------------------------------------------

create or replace function public.staff_validate(p_player_token text, p_objective uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  return app.card_validate((who ->> 'player_id')::uuid, p_objective, auth.uid());
end;
$$;

create or replace function public.staff_increment(p_player_token text, p_objective uuid, p_amount int default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_amount is null or p_amount not between 1 and 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_amount');
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  return app.card_increment((who ->> 'player_id')::uuid, p_objective, p_amount, auth.uid());
end;
$$;

create or replace function public.redeem_reward(p_player_token text, p_player_reward uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  return app.redeem_voucher((who ->> 'player_id')::uuid, p_player_reward, auth.uid(), null);
end;
$$;

-- ---------------------------------------------------------------------------
-- The tablet
-- ---------------------------------------------------------------------------

-- One action from the card on a tablet: check_in, validate, increment (by one) or
-- redeem. The acting staff member confirms it with their PIN (the 4.8 lockouts apply);
-- the action is credited to them and the audit log records the tablet.
create or replace function public.device_card_action(
  p_secret text, p_staff uuid, p_pin text, p_player_token text, p_action text, p_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller record;
  outcome text;
  who jsonb;
  player uuid;
  result jsonb;
begin
  select * into caller from app.device_caller('device_card_action', p_secret, p_staff);
  if caller.problem is not null then
    return jsonb_build_object('ok', false, 'error', caller.problem);
  end if;
  if p_staff is null then
    return jsonb_build_object('ok', false, 'error', 'not_staff');
  end if;
  if p_action is null or p_action not in ('check_in', 'validate', 'increment', 'redeem')
     or (p_action <> 'check_in' and p_id is null) then
    return jsonb_build_object('ok', false, 'error', 'invalid_action');
  end if;
  outcome := app.verify_staff_pin(p_staff, p_pin, caller.device_id);
  if outcome <> 'ok' then
    return jsonb_build_object('ok', false, 'error', 'pin_' || outcome);
  end if;
  who := app.check_player_token(p_player_token, 'verify_player_token:device:' || caller.device_id);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  player := (who ->> 'player_id')::uuid;

  result := case p_action
    when 'check_in' then app.record_visit(player, 'staff', p_staff)
    when 'validate' then app.card_validate(player, p_id, p_staff)
    when 'increment' then app.card_increment(player, p_id, 1, p_staff)
    else app.redeem_voucher(player, p_id, p_staff, caller.device_id)
  end;
  if (result ->> 'ok')::boolean and p_action <> 'redeem' then
    perform audit.write('staff_device.card_action', p_staff, caller.device_id, player::text, null,
                        jsonb_build_object('action', p_action, 'id', p_id));
  end if;
  return result;
end;
$$;

revoke execute on function app.card_validate(uuid, uuid, uuid), app.card_increment(uuid, uuid, int, uuid),
  app.redeem_voucher(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.device_card_action(text, uuid, text, text, text, uuid) from public, authenticated;
grant execute on function public.device_card_action(text, uuid, text, text, text, uuid) to anon;
