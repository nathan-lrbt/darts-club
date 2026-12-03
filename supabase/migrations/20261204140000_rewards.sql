-- Rewards: catalog, triggers, grants, redemption (tasks 9.1, 9.2; loyalty-rewards spec;
-- design decision 23 "Reward triggers").
--
-- Rewards are granted when the triggering event happens (level unlock, objective
-- completion), so trigger changes only affect later unlocks. Vouchers are redeemed by
-- staff after scanning the player's QR code, once, within their validity and the
-- alcohol age rules (computed on the redemption day).

-- ---------------------------------------------------------------------------
-- Catalog and triggers
-- ---------------------------------------------------------------------------
create table public.rewards (
  id               uuid primary key default gen_random_uuid(),
  title            jsonb not null check (app.is_localized(title)),
  description      jsonb check (description is null or app.is_localized(description)),
  type             text not null check (type in ('badge', 'status', 'voucher')),
  alcohol_category text not null default 'none' check (alcohol_category in ('none', 'fermented', 'distilled')),
  validity_days    int check (validity_days between 1 and 3650),
  badge_path       text check (char_length(badge_path) <= 200),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Only vouchers are consumed: badges and statuses are permanent.
  check (type = 'voucher' or (alcohol_category = 'none' and validity_days is null))
);

create table public.reward_triggers (
  id           uuid primary key default gen_random_uuid(),
  reward_id    uuid not null references public.rewards (id) on delete restrict,
  -- 'challenge' arrives with club challenges.
  trigger_type text not null check (trigger_type in ('level', 'objective')),
  level_id     uuid references public.levels (id) on delete cascade,
  objective_id uuid references public.objectives (id) on delete cascade,
  created_at   timestamptz not null default now(),
  check ((trigger_type = 'level') = (level_id is not null and objective_id is null)),
  check ((trigger_type = 'objective') = (objective_id is not null and level_id is null))
);
create unique index reward_triggers_level on public.reward_triggers (reward_id, level_id) where level_id is not null;
create unique index reward_triggers_objective on public.reward_triggers (reward_id, objective_id) where objective_id is not null;
create index reward_triggers_level_idx on public.reward_triggers (level_id);
create index reward_triggers_objective_idx on public.reward_triggers (objective_id);

create table public.player_rewards (
  id             uuid primary key default gen_random_uuid(),
  player_id      uuid not null references public.profiles (id) on delete cascade,
  -- restrict: a reward that was granted can only be deactivated, never deleted.
  reward_id      uuid not null references public.rewards (id) on delete restrict,
  source         text not null check (source in ('level', 'objective', 'manual')),
  source_id      uuid,
  granted_at     timestamptz not null default now(),
  granted_by     uuid references public.profiles (id) on delete set null,
  grant_reason   text check (char_length(grant_reason) <= 500),
  -- Under-age players: the first day the voucher can be redeemed.
  available_from date,
  expires_at     timestamptz,
  redeemed_at    timestamptz,
  redeemed_by    uuid references public.profiles (id) on delete set null,
  check ((source = 'manual') = (source_id is null)),
  -- redeemed_by may be cleared if the staff account is deleted; never set without a date.
  check (redeemed_by is null or redeemed_at is not null)
);
-- One grant per player, reward and triggering event.
create unique index player_rewards_once on public.player_rewards (player_id, reward_id, source, source_id)
  where source <> 'manual';
create index player_rewards_player_idx on public.player_rewards (player_id);

create trigger rewards_touch_updated_at before update on public.rewards
  for each row execute function app.touch_updated_at();
create trigger rewards_audit after insert or update or delete on public.rewards
  for each row execute function app.audit_config_change();
create trigger reward_triggers_audit after insert or update or delete on public.reward_triggers
  for each row execute function app.audit_config_change();

alter table public.rewards enable row level security;
alter table public.reward_triggers enable row level security;
alter table public.player_rewards enable row level security;
revoke all on public.rewards, public.reward_triggers, public.player_rewards from anon, authenticated;
grant select on public.rewards, public.reward_triggers, public.player_rewards to authenticated;

create policy rewards_select on public.rewards for select to authenticated
  using (active or (select app.is_staff())
         or exists (select 1 from public.player_rewards pr where pr.reward_id = rewards.id and pr.player_id = (select auth.uid())));
create policy reward_triggers_select on public.reward_triggers for select to authenticated using (true);
create policy player_rewards_select on public.player_rewards for select to authenticated
  using ((player_id = (select auth.uid()) and (select app.session_verified())) or (select app.is_staff()));

-- ---------------------------------------------------------------------------
-- Dates
-- ---------------------------------------------------------------------------

-- The first day a person born on p_birthdate is p_years old (29 February counts as 1 March).
create or replace function app.date_reaching_age(p_birthdate date, p_years int)
returns date
language plpgsql
stable
set search_path = ''
as $$
declare
  d date := (p_birthdate + make_interval(years => p_years))::date;
begin
  if extract(year from age(d, p_birthdate)) < p_years then
    d := d + 1;
  end if;
  return d;
end;
$$;

-- The end of a club day (midnight Europe/Zurich at the start of the next day).
create or replace function app.end_of_club_day(p_day date)
returns timestamptz
language sql
immutable
set search_path = ''
as $$ select ((p_day + 1)::timestamp at time zone 'Europe/Zurich') $$;

-- The alcohol age a voucher needs (0 when none).
create or replace function app.reward_min_age(p_category text)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select case p_category
    when 'fermented' then coalesce(app.setting_int('alcohol.min_age_fermented'), 16)
    when 'distilled' then coalesce(app.setting_int('alcohol.min_age_distilled'), 18)
    else 0 end
$$;

-- ---------------------------------------------------------------------------
-- Granting
-- ---------------------------------------------------------------------------

-- Grants one reward. Vouchers expire at the end of their last valid day; an under-age
-- player sees "available from <date>" and the expiry moves to 60 days after that date.
create or replace function app.grant_reward(
  p_player uuid, p_reward uuid, p_source text, p_source_id uuid, p_by uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.rewards;
  birth date;
  from_day date;
  expires timestamptz;
  granted uuid;
begin
  select * into r from public.rewards where id = p_reward;
  select birthdate into birth from public.profiles where id = p_player;
  if r.type = 'voucher' then
    if r.validity_days is not null then
      expires := app.end_of_club_day(app.visit_day() + r.validity_days);
    end if;
    if r.alcohol_category <> 'none' then
      from_day := app.date_reaching_age(birth, app.reward_min_age(r.alcohol_category));
      if from_day <= (now() at time zone 'Europe/Zurich')::date then
        from_day := null;
      elsif expires is not null then
        expires := greatest(expires, app.end_of_club_day(from_day + 60));
      end if;
    end if;
  end if;
  insert into public.player_rewards (player_id, reward_id, source, source_id, granted_by, grant_reason,
                                     available_from, expires_at)
  values (p_player, p_reward, p_source, p_source_id, p_by, p_reason, from_day, expires)
  on conflict do nothing
  returning id into granted;
  return granted;
end;
$$;

-- Grants every active reward attached to an event.
create or replace function app.grant_triggered_rewards(p_player uuid, p_type text, p_source_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reward uuid;
begin
  for reward in
    select t.reward_id from public.reward_triggers t join public.rewards r on r.id = t.reward_id and r.active
    where t.trigger_type = p_type
      and case p_type when 'level' then t.level_id else t.objective_id end = p_source_id
  loop
    perform app.grant_reward(p_player, reward, p_type, p_source_id, null, null);
  end loop;
end;
$$;

create or replace function app.rewards_on_level_unlock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.grant_triggered_rewards(new.player_id, 'level', new.level_id);
  return null;
end;
$$;
create trigger player_levels_rewards after insert on public.player_levels
  for each row execute function app.rewards_on_level_unlock();

create or replace function app.rewards_on_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.grant_triggered_rewards(new.player_id, 'objective', new.objective_id);
  return null;
end;
$$;
create trigger objective_completions_rewards after insert on public.objective_completions
  for each row execute function app.rewards_on_completion();

revoke execute on function app.date_reaching_age(date, int), app.end_of_club_day(date), app.reward_min_age(text),
  app.grant_reward(uuid, uuid, text, uuid, uuid, text), app.grant_triggered_rewards(uuid, text, uuid),
  app.rewards_on_level_unlock(), app.rewards_on_completion()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Admin: grants a reward to a player by hand, with a reason (birthday, founding member...).
create or replace function public.grant_reward(p_player uuid, p_reward uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text := btrim(p_reason);
  granted uuid;
begin
  if not app.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if reason is null or char_length(reason) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if not exists (select 1 from public.profiles where id = p_player and status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if not exists (select 1 from public.rewards where id = p_reward and active) then
    return jsonb_build_object('ok', false, 'error', 'reward_not_found');
  end if;
  granted := app.grant_reward(p_player, p_reward, 'manual', null, auth.uid(), reason);
  perform audit.write('reward.grant', auth.uid(), null, p_player::text, null,
                      jsonb_build_object('reward_id', p_reward, 'player_reward_id', granted, 'reason', reason));
  return jsonb_build_object('ok', true, 'player_reward_id', granted);
end;
$$;

-- Staff: redeems a voucher of the player whose QR code was scanned. Row-locked, so two
-- devices redeeming at once get one success and one "already_redeemed".
create or replace function public.redeem_reward(p_player_token text, p_player_reward uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
  player uuid;
  pr public.player_rewards;
  r public.rewards;
  min_age int;
  player_age int;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  player := (who ->> 'player_id')::uuid;
  select * into pr from public.player_rewards where id = p_player_reward and player_id = player for update;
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
  select app.age_on_club_date(birthdate) into player_age from public.profiles where id = player;
  if player_age < min_age then
    return jsonb_build_object('ok', false, 'error', 'under_age', 'min_age', min_age, 'age', player_age);
  end if;
  update public.player_rewards set redeemed_at = now(), redeemed_by = auth.uid() where id = pr.id;
  perform audit.write('reward.redeem', auth.uid(), null, player::text, null,
                      jsonb_build_object('player_reward_id', pr.id, 'reward_id', r.id));
  return jsonb_build_object('ok', true, 'redeemed_at', now());
end;
$$;

-- Player: the wallet (badges, statuses, vouchers by state).
create or replace function public.my_wallet()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return (
    with items as (
      select pr.id, r.type, r.title, r.description, r.badge_path, r.alcohol_category,
             pr.granted_at, pr.expires_at, pr.redeemed_at,
             case when pr.available_from > (now() at time zone 'Europe/Zurich')::date then pr.available_from end
               as available_from,
             case when r.type <> 'voucher' then 'permanent'
                  when pr.redeemed_at is not null then 'redeemed'
                  when pr.expires_at is not null and pr.expires_at <= now() then 'expired'
                  else 'available' end as state
      from public.player_rewards pr join public.rewards r on r.id = pr.reward_id
      where pr.player_id = me
    )
    select jsonb_build_object(
      'badges', coalesce(jsonb_agg(to_jsonb(i) - 'state' - 'type' order by i.granted_at) filter (where i.type = 'badge'), '[]'),
      'statuses', coalesce(jsonb_agg(to_jsonb(i) - 'state' - 'type' order by i.granted_at) filter (where i.type = 'status'), '[]'),
      'available', coalesce(jsonb_agg(to_jsonb(i) - 'type' order by i.expires_at nulls last, i.granted_at) filter (where i.state = 'available'), '[]'),
      'redeemed', coalesce(jsonb_agg(to_jsonb(i) - 'type' order by i.redeemed_at desc) filter (where i.state = 'redeemed'), '[]'),
      'expired', coalesce(jsonb_agg(to_jsonb(i) - 'type' order by i.expires_at desc) filter (where i.state = 'expired'), '[]'))
    from items i
  );
end;
$$;

revoke execute on function public.grant_reward(uuid, uuid, text), public.redeem_reward(text, uuid), public.my_wallet()
  from public, anon;
grant execute on function public.grant_reward(uuid, uuid, text), public.redeem_reward(text, uuid), public.my_wallet()
  to authenticated;

-- ---------------------------------------------------------------------------
-- Seed: default level rewards (loyalty-rewards "Seeded level rewards")
-- ---------------------------------------------------------------------------
do $$
declare
  lvl record;
  badge uuid;
  perk uuid;
begin
  if exists (select 1 from public.rewards) then
    return;
  end if;
  for lvl in select id, position, name ->> 'fr' as name from public.levels where active and position <= 5 order by position loop
    insert into public.rewards (title, description, type)
    values (jsonb_build_object('fr', 'Badge ' || regexp_replace(lvl.name, '^\d+\s*', ''),
                               'en', regexp_replace(lvl.name, '^\d+\s*', '') || ' badge'),
            jsonb_build_object('fr', 'Niveau ' || lpad(lvl.position::text, 2, '0') || ' débloqué.',
                               'en', 'Level ' || lpad(lvl.position::text, 2, '0') || ' unlocked.'),
            'badge')
    returning id into badge;
    insert into public.rewards (title, type, alcohol_category, validity_days)
    select v.title, v.type, v.alcohol, v.days
    from (values
      (1, jsonb_build_object('fr', 'Boisson sans alcool offerte', 'en', 'Free soft drink'), 'voucher', 'none', 60),
      (2, jsonb_build_object('fr', 'Bière pression offerte', 'en', 'Free draught beer'), 'voucher', 'fermented', 60),
      (3, jsonb_build_object('fr', '30 minutes de piste offertes', 'en', '30 minutes of free lane time'), 'voucher', 'none', 60),
      (4, jsonb_build_object('fr', 'Inscription à un tournoi offerte', 'en', 'Free tournament entry'), 'voucher', 'none', 60),
      (5, jsonb_build_object('fr', '1205 VIP', 'en', '1205 VIP'), 'status', 'none', null)
    ) as v(position, title, type, alcohol, days)
    where v.position = lvl.position
    returning id into perk;
    insert into public.reward_triggers (reward_id, trigger_type, level_id)
    values (badge, 'level', lvl.id), (perk, 'level', lvl.id);
  end loop;
end;
$$;

-- Players who already unlocked levels get those levels' rewards.
select app.grant_triggered_rewards(pl.player_id, 'level', pl.level_id) from public.player_levels pl;
