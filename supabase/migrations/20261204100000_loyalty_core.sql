-- Loyalty progression core (tasks 8.1–8.3; loyalty-progression spec; design decision 6).
--
-- Levels and objectives are data (admin-editable). Activity feeds per-player metric
-- counters; app.evaluate_player() completes automatic objectives in unlocked levels
-- and unlocks the next level when the current one reaches its threshold, repeating so
-- that objectives already met in a newly unlocked level complete at once (catch-up).

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
create table public.levels (
  id               uuid primary key default gen_random_uuid(),
  position         int not null check (position >= 1),
  name             jsonb not null check (app.is_localized(name)),
  tagline          jsonb check (tagline is null or app.is_localized(tagline)),
  badge_path       text check (char_length(badge_path) <= 200),
  unlock_threshold int not null check (unlock_threshold >= 1),
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- One active level per position (removed levels keep their row for history).
create unique index levels_active_position on public.levels (position) where active;

create table public.objectives (
  id                 uuid primary key default gen_random_uuid(),
  level_id           uuid not null references public.levels (id) on delete restrict,
  position           int not null check (position >= 1),
  title              jsonb not null check (app.is_localized(title)),
  description        jsonb check (description is null or app.is_localized(description)),
  kind               text not null check (kind in ('one_off', 'counter')),
  target             int not null default 1 check (target >= 1),
  mode               text not null check (mode in ('automatic', 'self_declared', 'witnessed', 'staff')),
  metric             text check (metric in (
                       'account_created', 'visits', 'games_played', 'play_minutes',
                       'traditional_lane_played', 'electronic_lane_played', 'both_lane_types_played',
                       'best_round_at_least', 'rounds_at_least', 'triples', 'doubles', 'good_round_streak',
                       'personal_best_beaten', 'training_sessions_completed',
                       'tournaments_entered', 'tournament_matches_won', 'tournament_final_reached',
                       'friend_referred', 'club_challenge_completed', 'level_objectives_completed')),
  -- N for best_round_at_least(N), rounds_at_least(N), good_round_streak(N, length).
  metric_param       int check (metric_param >= 1),
  metric_length      int check (metric_length >= 2),
  -- false: counted from account creation (default); true: only since the level unlocked.
  count_since_unlock boolean not null default false,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (kind = 'counter' or target = 1),
  check ((mode = 'automatic') = (metric is not null)),
  check ((metric in ('best_round_at_least', 'rounds_at_least', 'good_round_streak')) = (metric_param is not null)),
  check ((metric = 'good_round_streak') = (metric_length is not null))
);
create unique index objectives_active_position on public.objectives (level_id, position) where active;
create index objectives_level_idx on public.objectives (level_id);

-- The counter key an objective reads, e.g. visits, rounds_at_least:60, good_round_streak:40:3.
-- best_round_at_least(N) reads the best round itself (best_round).
create or replace function app.objective_metric_key(p_metric text, p_param int, p_length int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_metric is null then null
    when p_metric = 'best_round_at_least' then 'best_round'
    when p_metric = 'good_round_streak' then 'good_round_streak:' || p_param || ':' || p_length
    when p_metric = 'rounds_at_least' then 'rounds_at_least:' || p_param
    else p_metric
  end
$$;

-- A level's threshold cannot exceed its active objectives. Checked at commit, so an
-- admin can change both in one transaction.
create or replace function app.check_level_threshold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  lvl uuid;
  threshold int;
  objective_count int;
begin
  -- NEW has no level_id on levels: read the field per table.
  if tg_table_name = 'levels' then
    lvl := new.id;
  elsif tg_op = 'DELETE' then
    lvl := old.level_id;
  else
    lvl := new.level_id;
  end if;
  select unlock_threshold into threshold from public.levels where id = lvl and active;
  if not found then
    return null;
  end if;
  select count(*) into objective_count from public.objectives where level_id = lvl and active;
  if threshold > objective_count then
    raise exception 'threshold_above_objectives' using errcode = '23514',
      detail = format('threshold %s, active objectives %s', threshold, objective_count);
  end if;
  return null;
end;
$$;

create constraint trigger levels_threshold_check after insert or update on public.levels
  deferrable initially deferred for each row execute function app.check_level_threshold();
create constraint trigger objectives_threshold_check after insert or update or delete on public.objectives
  deferrable initially deferred for each row execute function app.check_level_threshold();

create trigger levels_touch_updated_at before update on public.levels
  for each row execute function app.touch_updated_at();
create trigger objectives_touch_updated_at before update on public.objectives
  for each row execute function app.touch_updated_at();
create trigger levels_audit after insert or update or delete on public.levels
  for each row execute function app.audit_config_change();
create trigger objectives_audit after insert or update or delete on public.objectives
  for each row execute function app.audit_config_change();

-- ---------------------------------------------------------------------------
-- Player state
-- ---------------------------------------------------------------------------
create table public.player_metrics (
  player_id  uuid not null references public.profiles (id) on delete cascade,
  metric     text not null check (char_length(metric) <= 80),
  value      bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (player_id, metric)
);

create table public.player_levels (
  player_id   uuid not null references public.profiles (id) on delete cascade,
  level_id    uuid not null references public.levels (id) on delete restrict,
  unlocked_at timestamptz not null default now(),
  -- Metric values at unlock, for objectives counted only since then.
  baseline    jsonb not null default '{}'::jsonb,
  primary key (player_id, level_id)
);

create table public.objective_completions (
  id            uuid primary key default gen_random_uuid(),
  player_id     uuid not null references public.profiles (id) on delete cascade,
  objective_id  uuid not null references public.objectives (id) on delete restrict,
  source        text not null check (source in ('automatic', 'self_declared', 'witnessed', 'staff', 'staff_override')),
  validated_by  uuid references public.profiles (id) on delete set null,
  witness_id    uuid references public.profiles (id) on delete set null,
  completed_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles (id) on delete set null,
  revoke_reason text check (char_length(revoke_reason) <= 500),
  check ((revoked_at is null and revoked_by is null and revoke_reason is null)
         or (revoked_at is not null and revoke_reason is not null))
);
-- At most one live completion per player and objective; revoked ones stay as history.
create unique index objective_completions_live on public.objective_completions (player_id, objective_id)
  where revoked_at is null;
create index objective_completions_player_idx on public.objective_completions (player_id);

-- Player claims (task 8.4). Self-declared claims are confirmed at once; witness
-- requests stay pending for 15 minutes. Each row also counts toward the daily limits.
create table public.objective_claims (
  id           uuid primary key default gen_random_uuid(),
  player_id    uuid not null references public.profiles (id) on delete cascade,
  objective_id uuid not null references public.objectives (id) on delete restrict,
  kind         text not null check (kind in ('self_declared', 'witnessed')),
  status       text not null default 'pending' check (status in ('pending', 'confirmed')),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '15 minutes',
  witness_id   uuid references public.profiles (id) on delete set null,
  confirmed_at timestamptz,
  check ((status = 'confirmed') = (confirmed_at is not null)),
  check (witness_id is null or witness_id <> player_id)
);
create index objective_claims_player_idx on public.objective_claims (player_id, status);
create index objective_claims_witness_idx on public.objective_claims (witness_id, confirmed_at);

-- ---------------------------------------------------------------------------
-- Access: the catalog is readable by signed-in users; player state by its owner
-- (verified session) and by staff. All writes go through functions.
-- ---------------------------------------------------------------------------
alter table public.levels enable row level security;
alter table public.objectives enable row level security;
alter table public.player_metrics enable row level security;
alter table public.player_levels enable row level security;
alter table public.objective_completions enable row level security;
alter table public.objective_claims enable row level security;
revoke all on public.levels, public.objectives, public.player_metrics, public.player_levels,
  public.objective_completions, public.objective_claims from anon, authenticated;
grant select on public.levels, public.objectives, public.player_metrics, public.player_levels,
  public.objective_completions, public.objective_claims to authenticated;

create policy levels_select on public.levels for select to authenticated
  using (active or (select app.is_staff()));
create policy objectives_select on public.objectives for select to authenticated
  using (active or (select app.is_staff()));
create policy player_metrics_select on public.player_metrics for select to authenticated
  using ((player_id = (select auth.uid()) and (select app.session_verified())) or (select app.is_staff()));
create policy player_levels_select on public.player_levels for select to authenticated
  using ((player_id = (select auth.uid()) and (select app.session_verified())) or (select app.is_staff()));
create policy objective_completions_select on public.objective_completions for select to authenticated
  using ((player_id = (select auth.uid()) and (select app.session_verified())) or (select app.is_staff()));
create policy objective_claims_select on public.objective_claims for select to authenticated
  using ((player_id = (select auth.uid()) and (select app.session_verified())) or (select app.is_staff()));

-- ---------------------------------------------------------------------------
-- Engine
-- ---------------------------------------------------------------------------

-- Adds to a player's counter (or keeps the maximum, for best values) and re-evaluates.
create or replace function app.bump_metric(p_player uuid, p_metric text, p_delta bigint default 1, p_max boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.player_metrics as m (player_id, metric, value) values (p_player, p_metric, p_delta)
  on conflict (player_id, metric) do update
    set value = case when p_max then greatest(m.value, excluded.value) else m.value + excluded.value end,
        updated_at = now();
  perform app.evaluate_player(p_player);
end;
$$;

-- Live completed objectives of a player in a level (active objectives only).
create or replace function app.level_completed_count(p_player uuid, p_level uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.objective_completions c
  join public.objectives o on o.id = c.objective_id
  where c.player_id = p_player and c.revoked_at is null and o.level_id = p_level and o.active
$$;

-- Current progress of a player on an objective (compared with its target).
create or replace function app.objective_progress(p_player uuid, p_objective uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o public.objectives;
  key text;
  current_value bigint;
  base bigint := 0;
begin
  select * into o from public.objectives where id = p_objective;
  if o.metric is null then
    -- Manual objectives: staff-incremented counters use a per-objective key.
    select coalesce(max(value), 0) into current_value from public.player_metrics
    where player_id = p_player and metric = 'objective:' || o.id;
    return current_value;
  end if;
  if o.metric = 'level_objectives_completed' then
    return (select count(*) from public.objective_completions c join public.objectives x on x.id = c.objective_id
            where c.player_id = p_player and c.revoked_at is null and x.level_id = o.level_id and x.active
              and x.id <> o.id);
  end if;
  key := app.objective_metric_key(o.metric, o.metric_param, o.metric_length);
  select coalesce(max(value), 0) into current_value from public.player_metrics where player_id = p_player and metric = key;
  if o.metric = 'best_round_at_least' then
    return case when current_value >= o.metric_param then 1 else 0 end;
  end if;
  if o.count_since_unlock then
    select coalesce((baseline ->> key)::bigint, 0) into base from public.player_levels
    where player_id = p_player and level_id = o.level_id;
  end if;
  return greatest(current_value - base, 0);
end;
$$;

-- The player's highest unlocked active level, or null.
create or replace function app.current_level(p_player uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id from public.player_levels pl join public.levels l on l.id = pl.level_id
  where pl.player_id = p_player and l.active
  order by l.position desc limit 1
$$;

create or replace function app.unlock_level(p_player uuid, p_level uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.player_levels (player_id, level_id, baseline)
  select p_player, p_level, coalesce(jsonb_object_agg(metric, value), '{}'::jsonb)
  from public.player_metrics where player_id = p_player
  on conflict do nothing;
  -- Rewards (loyalty-rewards) and notifications hook in here.
end;
$$;

-- Completes met automatic objectives in unlocked levels, then unlocks the next level
-- while the current one reaches its threshold. Serialized per player.
create or replace function app.evaluate_player(p_player uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cur uuid;
  cur_position int;
  cur_threshold int;
  next_level uuid;
begin
  if not exists (select 1 from public.profiles where id = p_player and status = 'active') then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('loyalty:' || p_player));
  -- Every player starts at the first active level.
  if app.current_level(p_player) is null then
    select id into next_level from public.levels where active order by position limit 1;
    if next_level is null then
      return;
    end if;
    perform app.unlock_level(p_player, next_level);
  end if;

  loop
    insert into public.objective_completions (player_id, objective_id, source)
    select p_player, o.id, 'automatic'
    from public.objectives o
    join public.player_levels pl on pl.level_id = o.level_id and pl.player_id = p_player
    join public.levels l on l.id = o.level_id and l.active
    where o.active and o.mode = 'automatic'
      -- Any completion, revoked included: an admin's revocation is not undone
      -- automatically (only staff can complete the objective again).
      and not exists (select 1 from public.objective_completions c
                      where c.player_id = p_player and c.objective_id = o.id)
      and app.objective_progress(p_player, o.id) >= o.target
    on conflict do nothing;

    cur := app.current_level(p_player);
    select position, unlock_threshold into cur_position, cur_threshold from public.levels where id = cur;
    select id into next_level from public.levels where active and position > cur_position order by position limit 1;
    exit when next_level is null or app.level_completed_count(p_player, cur) < cur_threshold;
    perform app.unlock_level(p_player, next_level);
  end loop;
end;
$$;

revoke execute on function app.objective_metric_key(text, int, int), app.check_level_threshold(),
  app.bump_metric(uuid, text, bigint, boolean), app.level_completed_count(uuid, uuid),
  app.objective_progress(uuid, uuid), app.current_level(uuid), app.unlock_level(uuid, uuid),
  app.evaluate_player(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Metric producers available now: account creation and visits. Games, training,
-- tournaments and referrals add theirs with their tables.
-- ---------------------------------------------------------------------------
create or replace function app.loyalty_on_profile_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.bump_metric(new.id, 'account_created', 1, true);
  return null;
end;
$$;
create trigger profiles_loyalty_start after insert on public.profiles
  for each row execute function app.loyalty_on_profile_created();

create or replace function app.loyalty_on_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.bump_metric(new.player_id, 'visits', 1);
  return null;
end;
$$;
create trigger visits_loyalty after insert on public.visits
  for each row execute function app.loyalty_on_visit();

revoke execute on function app.loyalty_on_profile_created(), app.loyalty_on_visit() from public, anon, authenticated;
