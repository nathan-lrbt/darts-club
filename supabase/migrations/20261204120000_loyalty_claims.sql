-- Loyalty claims and validation (task 8.4; loyalty-progression spec: self-declared,
-- witnessed and staff validation, staff override, revocation; design decision 7).
--
-- Every function returns {ok, error} for expected refusals and raises not_authorized
-- for callers without the right role. Player-facing functions act on auth.uid() only.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Why an objective cannot be completed now for a player, or null when it can.
-- p_by_player: claims made by players; they cannot redo an objective an admin revoked.
create or replace function app.objective_blocker(p_player uuid, p_objective uuid, p_modes text[], p_by_player boolean)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o public.objectives;
begin
  select x.* into o from public.objectives x join public.levels l on l.id = x.level_id
  where x.id = p_objective and x.active and l.active;
  if not found then
    return 'not_found';
  end if;
  if not (o.mode = any (p_modes)) then
    return 'wrong_mode';
  end if;
  if not exists (select 1 from public.player_levels where player_id = p_player and level_id = o.level_id) then
    return 'level_locked';
  end if;
  if exists (select 1 from public.objective_completions
             where player_id = p_player and objective_id = p_objective and revoked_at is null) then
    return 'already_completed';
  end if;
  if p_by_player and exists (select 1 from public.objective_completions
                             where player_id = p_player and objective_id = p_objective) then
    return 'revoked';
  end if;
  return null;
end;
$$;

-- Serializes loyalty changes for one player (same lock as app.evaluate_player).
create or replace function app.lock_player_loyalty(p_player uuid)
returns void
language sql
set search_path = ''
as $$ select pg_advisory_xact_lock(hashtext('loyalty:' || p_player)) $$;

-- Records a completion and re-evaluates, reporting a level unlocked as a result.
create or replace function app.complete_objective(
  p_player uuid, p_objective uuid, p_source text, p_validated_by uuid, p_witness uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_level uuid := app.current_level(p_player);
  after_level uuid;
  completion uuid;
  unlocked jsonb;
begin
  insert into public.objective_completions (player_id, objective_id, source, validated_by, witness_id)
  values (p_player, p_objective, p_source, p_validated_by, p_witness)
  returning id into completion;
  perform app.evaluate_player(p_player);
  after_level := app.current_level(p_player);
  if after_level is distinct from before_level then
    select jsonb_build_object('id', id, 'position', position, 'name', name) into unlocked
    from public.levels where id = after_level;
  end if;
  return jsonb_build_object('ok', true, 'completed', true, 'completion_id', completion,
                            'level_unlocked', unlocked);
end;
$$;

-- Adds manual progress: counters advance by p_amount and complete at their target;
-- one-off objectives complete at once.
create or replace function app.progress_objective(
  p_player uuid, p_objective uuid, p_amount int, p_source text, p_validated_by uuid, p_witness uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.objectives;
  progress bigint;
begin
  select * into o from public.objectives where id = p_objective;
  if o.kind = 'counter' then
    insert into public.player_metrics as m (player_id, metric, value)
    values (p_player, 'objective:' || o.id, p_amount)
    on conflict (player_id, metric) do update set value = m.value + excluded.value, updated_at = now()
    returning value into progress;
    if progress < o.target then
      return jsonb_build_object('ok', true, 'completed', false, 'progress', progress, 'target', o.target);
    end if;
  end if;
  return app.complete_objective(p_player, p_objective, p_source, p_validated_by, p_witness)
         || jsonb_build_object('progress', o.target, 'target', o.target);
end;
$$;

revoke execute on function app.objective_blocker(uuid, uuid, text[], boolean), app.lock_player_loyalty(uuid),
  app.complete_objective(uuid, uuid, text, uuid, uuid), app.progress_objective(uuid, uuid, int, text, uuid, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Players
-- ---------------------------------------------------------------------------

-- "I did it" on a self-declared objective, within the daily limit.
create or replace function public.claim_self_declared(p_objective uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  blocker text;
  per_day int := coalesce(app.setting_int('loyalty.self_declared_per_day'), 3);
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  perform app.lock_player_loyalty(me);
  blocker := app.objective_blocker(me, p_objective, array['self_declared'], true);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  if (select count(*) from public.objective_claims
      where player_id = me and kind = 'self_declared' and app.visit_day(confirmed_at) = app.visit_day()) >= per_day then
    return jsonb_build_object('ok', false, 'error', 'daily_limit');
  end if;
  insert into public.objective_claims (player_id, objective_id, kind, status, confirmed_at)
  values (me, p_objective, 'self_declared', 'confirmed', now());
  return app.progress_objective(me, p_objective, 1, 'self_declared', null, null);
end;
$$;

-- Opens a witness request (15 minutes); repeated taps return the pending one.
create or replace function public.request_witness(p_objective uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  blocker text;
  claim public.objective_claims;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not app.rate_limit('request_witness:' || me, 20, interval '1 hour') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  perform app.lock_player_loyalty(me);
  blocker := app.objective_blocker(me, p_objective, array['witnessed'], true);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  if not app.is_checked_in(me) then
    return jsonb_build_object('ok', false, 'error', 'not_checked_in');
  end if;
  select * into claim from public.objective_claims
  where player_id = me and objective_id = p_objective and kind = 'witnessed'
    and status = 'pending' and expires_at > now();
  if not found then
    insert into public.objective_claims (player_id, objective_id, kind)
    values (me, p_objective, 'witnessed') returning * into claim;
  end if;
  return jsonb_build_object('ok', true, 'claim_id', claim.id, 'expires_at', claim.expires_at);
end;
$$;

-- The witness scanned the claimant's QR code: their pending requests.
create or replace function public.witness_lookup(p_player_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  who jsonb;
  claimant uuid;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  claimant := (who ->> 'player_id')::uuid;
  if claimant = me then
    return jsonb_build_object('ok', false, 'error', 'own_claim');
  end if;
  if not app.is_checked_in(me) then
    return jsonb_build_object('ok', false, 'error', 'not_checked_in');
  end if;
  return jsonb_build_object('ok', true, 'nickname', who -> 'nickname', 'claims', coalesce((
    select jsonb_agg(jsonb_build_object('claim_id', c.id, 'objective_id', o.id, 'title', o.title,
                                        'expires_at', c.expires_at) order by c.created_at)
    from public.objective_claims c join public.objectives o on o.id = c.objective_id
    where c.player_id = claimant and c.kind = 'witnessed' and c.status = 'pending' and c.expires_at > now()
  ), '[]'::jsonb));
end;
$$;

-- The witness confirms: both checked in today, not the claimant, 5 per witness per day.
create or replace function public.witness_confirm(p_claim_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  claim public.objective_claims;
  blocker text;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select * into claim from public.objective_claims where id = p_claim_id and kind = 'witnessed' for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if claim.player_id = me then
    return jsonb_build_object('ok', false, 'error', 'own_claim');
  end if;
  if claim.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'already_confirmed');
  end if;
  if claim.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if not app.is_checked_in(me) then
    return jsonb_build_object('ok', false, 'error', 'not_checked_in');
  end if;
  if not app.is_checked_in(claim.player_id) then
    return jsonb_build_object('ok', false, 'error', 'claimant_not_checked_in');
  end if;
  perform app.lock_player_loyalty(me);
  if (select count(*) from public.objective_claims
      where witness_id = me and app.visit_day(confirmed_at) = app.visit_day()) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'witness_limit');
  end if;
  perform app.lock_player_loyalty(claim.player_id);
  blocker := app.objective_blocker(claim.player_id, claim.objective_id, array['witnessed'], true);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  update public.objective_claims set status = 'confirmed', witness_id = me, confirmed_at = now()
  where id = claim.id;
  return app.progress_objective(claim.player_id, claim.objective_id, 1, 'witnessed', null, me);
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff (aal2 sessions; staff devices with a PIN come with tasks 4.8–4.10)
-- ---------------------------------------------------------------------------

-- Completes a staff-mode objective for the player whose QR code was scanned.
create or replace function public.staff_validate(p_player_token text, p_objective uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
  player uuid;
  blocker text;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  who := public.verify_player_token(p_player_token);
  if not (who ->> 'ok')::boolean then
    return who;
  end if;
  player := (who ->> 'player_id')::uuid;
  perform app.lock_player_loyalty(player);
  blocker := app.objective_blocker(player, p_objective, array['staff'], false);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  return app.complete_objective(player, p_objective, 'staff', auth.uid(), null);
end;
$$;

-- Advances a staff-mode counter for the player whose QR code was scanned.
create or replace function public.staff_increment(p_player_token text, p_objective uuid, p_amount int default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  who jsonb;
  player uuid;
  blocker text;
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
  player := (who ->> 'player_id')::uuid;
  perform app.lock_player_loyalty(player);
  blocker := app.objective_blocker(player, p_objective, array['staff'], false);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  if (select kind from public.objectives where id = p_objective) <> 'counter' then
    return jsonb_build_object('ok', false, 'error', 'not_counter');
  end if;
  return app.progress_objective(player, p_objective, p_amount, 'staff', auth.uid(), null);
end;
$$;

-- Completes any objective, whatever its mode (automation failed, revoked by mistake...).
create or replace function public.staff_override(p_player uuid, p_objective uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text := btrim(p_reason);
  blocker text;
  result jsonb;
begin
  if not app.is_staff() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if reason is null or char_length(reason) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  if not exists (select 1 from public.profiles where id = p_player and status = 'active') then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  perform app.lock_player_loyalty(p_player);
  blocker := app.objective_blocker(p_player, p_objective,
                                   array['automatic', 'self_declared', 'witnessed', 'staff'], false);
  if blocker is not null then
    return jsonb_build_object('ok', false, 'error', blocker);
  end if;
  result := app.complete_objective(p_player, p_objective, 'staff_override', auth.uid(), null);
  perform audit.write('objective.override', auth.uid(), null, p_player::text, null,
                      jsonb_build_object('objective_id', p_objective, 'completion_id', result -> 'completion_id',
                                         'reason', reason));
  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admins
-- ---------------------------------------------------------------------------

-- Revokes a completion with a reason the player sees. The player keeps their level;
-- the objective can then only be completed again by staff.
create or replace function public.revoke_completion(p_completion uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text := btrim(p_reason);
  c public.objective_completions;
begin
  if not app.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if reason is null or char_length(reason) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'reason_required');
  end if;
  select * into c from public.objective_completions where id = p_completion and revoked_at is null for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  update public.objective_completions
  set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = reason
  where id = c.id;
  perform audit.write('objective.revoke', auth.uid(), null, c.player_id::text,
                      jsonb_build_object('completion_id', c.id, 'objective_id', c.objective_id, 'source', c.source),
                      jsonb_build_object('reason', reason));
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function
  public.claim_self_declared(uuid), public.request_witness(uuid), public.witness_lookup(text),
  public.witness_confirm(uuid), public.staff_validate(text, uuid), public.staff_increment(text, uuid, int),
  public.staff_override(uuid, uuid, text), public.revoke_completion(uuid, text)
  from public, anon;
grant execute on function
  public.claim_self_declared(uuid), public.request_witness(uuid), public.witness_lookup(text),
  public.witness_confirm(uuid), public.staff_validate(text, uuid), public.staff_increment(text, uuid, int),
  public.staff_override(uuid, uuid, text), public.revoke_completion(uuid, text)
  to authenticated;
