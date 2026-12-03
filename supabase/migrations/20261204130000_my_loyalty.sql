-- The player's loyalty overview in one call (task 8.8; loyalty-progression
-- "Progress overview" and "Validation restricted to unlocked levels").
--
-- Every active level with its objectives (progress, completion, revocation reason,
-- pending witness request), the current level, completed/total counts, the next
-- suggested objective and the self-declared claims left today.
create or replace function public.my_loyalty()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  current_id uuid;
  rows jsonb;
  per_day int := coalesce(app.setting_int('loyalty.self_declared_per_day'), 3);
  claimed_today int;
begin
  if not app.session_verified() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  current_id := app.current_level(me);

  with objective_rows as (
    select o.level_id, o.id, o.position, o.title, o.description, o.kind, o.target, o.mode,
           pl.player_id is not null as unlocked,
           live.id is not null as completed,
           live.completed_at,
           revoked.revoke_reason,
           -- Counted since unlock: nothing counts before the level unlocks.
           case when live.id is not null then o.target
                when o.count_since_unlock and pl.player_id is null then 0
                else least(app.objective_progress(me, o.id), o.target) end as progress,
           claim.id as claim_id, claim.expires_at as claim_expires_at
    from public.objectives o
    join public.levels l on l.id = o.level_id and l.active
    left join public.player_levels pl on pl.level_id = o.level_id and pl.player_id = me
    left join public.objective_completions live
      on live.objective_id = o.id and live.player_id = me and live.revoked_at is null
    left join lateral (
      select c.revoke_reason from public.objective_completions c
      where c.objective_id = o.id and c.player_id = me and c.revoked_at is not null
      order by c.revoked_at desc limit 1) revoked on live.id is null
    left join lateral (
      select c.id, c.expires_at from public.objective_claims c
      where c.objective_id = o.id and c.player_id = me and c.kind = 'witnessed'
        and c.status = 'pending' and c.expires_at > now()
      order by c.created_at desc limit 1) claim on true
    where o.active
  )
  select jsonb_agg(level_json order by position) into rows
  from (
    select l.position, jsonb_build_object(
      'id', l.id, 'position', l.position, 'name', l.name, 'tagline', l.tagline, 'badge_path', l.badge_path,
      'unlock_threshold', l.unlock_threshold,
      'unlocked', exists (select 1 from public.player_levels where player_id = me and level_id = l.id),
      'completed', (select count(*) from objective_rows r where r.level_id = l.id and r.completed),
      'objectives', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', r.id, 'position', r.position, 'title', r.title, 'description', r.description,
          'kind', r.kind, 'target', r.target, 'mode', r.mode, 'progress', r.progress,
          'completed', r.completed, 'completed_at', r.completed_at, 'revoke_reason', r.revoke_reason,
          'pending_claim', case when r.claim_id is null then null
                                else jsonb_build_object('id', r.claim_id, 'expires_at', r.claim_expires_at) end
        ) order by r.position)
        from objective_rows r where r.level_id = l.id), '[]'::jsonb)
    ) as level_json
    from public.levels l where l.active
  ) x;

  select count(*) into claimed_today from public.objective_claims
  where player_id = me and kind = 'self_declared' and app.visit_day(confirmed_at) = app.visit_day();

  return jsonb_build_object(
    'current_level_id', current_id,
    'completed_total', (select coalesce(sum((lv ->> 'completed')::int), 0) from jsonb_array_elements(rows) lv),
    'objectives_total', (select coalesce(sum(jsonb_array_length(lv -> 'objectives')), 0) from jsonb_array_elements(rows) lv),
    'self_declared_left', greatest(per_day - claimed_today, 0),
    'levels', coalesce(rows, '[]'::jsonb),
    -- The incomplete objective of the current level with the highest progress ratio.
    'next_objective', (
      select o from jsonb_array_elements(rows) lv, jsonb_array_elements(lv -> 'objectives') o
      where (lv ->> 'id')::uuid = current_id and not (o ->> 'completed')::boolean and o ->> 'revoke_reason' is null
      order by (o ->> 'progress')::numeric / (o ->> 'target')::numeric desc, (o ->> 'position')::int
      limit 1)
  );
end;
$$;

revoke execute on function public.my_loyalty() from public, anon;
grant execute on function public.my_loyalty() to authenticated;
