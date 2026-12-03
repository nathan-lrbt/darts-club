-- Append-only, hash-chained audit log (task 4.0; design decision 24; observability spec).
--
-- Each category (business, security) is its own chain, because the two expire at
-- different ages: retention then always removes the oldest part of a chain, and a
-- checkpoint keeps the remaining chain verifiable.

create extension if not exists pg_cron;

create schema if not exists audit;
comment on schema audit is 'Append-only audit log. Not exposed through the Data API.';
revoke all on schema audit from public;

create table audit.entries (
  id          bigint generated always as identity primary key,
  category    text not null check (category in ('business', 'security')),
  seq         bigint not null,             -- position in the category's chain, set by trigger
  occurred_at timestamptz not null default clock_timestamp(),
  event       text not null check (event ~ '^[a-z][a-z0-9_.]{2,80}$'),
  actor_id    uuid,                        -- user who acted (null for system jobs)
  device_id   uuid,                        -- staff device used, if any
  target      text check (char_length(target) <= 200), -- e.g. 'profile:<uuid>'
  before      jsonb,
  after       jsonb,
  prev_hash   bytea not null,
  hash        bytea not null,
  unique (category, seq)
);
create index entries_occurred_idx on audit.entries (occurred_at desc);
create index entries_event_idx on audit.entries (event, occurred_at desc);
create index entries_actor_idx on audit.entries (actor_id, occurred_at desc) where actor_id is not null;

-- Written only by the retention job: where each chain now starts.
create table audit.checkpoints (
  id            bigint generated always as identity primary key,
  category      text not null check (category in ('business', 'security')),
  through_seq   bigint not null,  -- last deleted entry's seq
  last_hash     bytea not null,   -- last deleted entry's hash
  deleted_count bigint not null,
  created_at    timestamptz not null default clock_timestamp()
);

revoke all on audit.entries, audit.checkpoints from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Hashing
-- ---------------------------------------------------------------------------
create or replace function audit.genesis_hash()
returns bytea
language sql
immutable
set search_path = ''
as $$ select decode(repeat('00', 32), 'hex') $$;

-- Canonical text of an entry: jsonb text output is deterministic (sorted keys),
-- and the time is rendered in UTC so the session time zone cannot change it.
create or replace function audit.entry_hash(e audit.entries)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.sha256(
    e.prev_hash || convert_to(jsonb_build_object(
      'category', e.category,
      'seq', e.seq,
      'occurred_at', to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'event', e.event,
      'actor_id', e.actor_id,
      'device_id', e.device_id,
      'target', e.target,
      'before', e.before,
      'after', e.after)::text, 'UTF8'))
$$;

-- Links each new entry to the head of its chain. The transaction-level advisory
-- lock serializes writers per chain so the chain stays linear.
create or replace function audit.chain_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  head record;
  cp record;
begin
  perform pg_advisory_xact_lock(hashtext('audit.chain:' || new.category));

  select seq, hash into head
  from audit.entries
  where category = new.category
  order by seq desc
  limit 1;

  if head.seq is null then
    -- Empty chain: continue from the latest checkpoint, or start from genesis.
    select through_seq, last_hash into cp
    from audit.checkpoints
    where category = new.category
    order by through_seq desc
    limit 1;
    new.seq := coalesce(cp.through_seq, 0) + 1;
    new.prev_hash := coalesce(cp.last_hash, audit.genesis_hash());
  else
    new.seq := head.seq + 1;
    new.prev_hash := head.hash;
  end if;

  new.hash := audit.entry_hash(new);
  return new;
end;
$$;

create trigger entries_chain
  before insert on audit.entries
  for each row execute function audit.chain_entry();

-- ---------------------------------------------------------------------------
-- Append-only enforcement: no update ever; delete only by the retention job.
-- ---------------------------------------------------------------------------
create or replace function audit.block_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and tg_table_name = 'entries'
     and current_setting('audit.retention', true) = 'on' then
    return old;
  end if;
  raise exception 'audit_log_append_only' using errcode = '42501';
end;
$$;

create trigger entries_append_only
  before update or delete on audit.entries
  for each row execute function audit.block_changes();
create trigger entries_no_truncate
  before truncate on audit.entries
  for each statement execute function audit.block_changes();
create trigger checkpoints_append_only
  before update or delete on audit.checkpoints
  for each row execute function audit.block_changes();
create trigger checkpoints_no_truncate
  before truncate on audit.checkpoints
  for each statement execute function audit.block_changes();

-- ---------------------------------------------------------------------------
-- Writing
-- ---------------------------------------------------------------------------
create or replace function audit.write(
  p_event    text,
  p_actor    uuid,
  p_device   uuid,
  p_target   text,
  p_before   jsonb,
  p_after    jsonb,
  p_category text default 'business')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id bigint;
begin
  insert into audit.entries (category, event, actor_id, device_id, target, before, after)
  values (p_category, p_event, p_actor, p_device, p_target, p_before, p_after)
  returning id into new_id;
  return new_id;
end;
$$;
-- Called from other server-side functions (which run as their owner) and from
-- Edge Functions with the service role; never by API users directly.
revoke execute on function audit.write(text, uuid, uuid, text, jsonb, jsonb, text) from public;
grant usage on schema audit to service_role;
grant execute on function audit.write(text, uuid, uuid, text, jsonb, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------
-- Checks both chains. Returns one row per category: valid, entries checked and
-- the first inconsistent entry's id.
create or replace function audit.verify_chain()
returns table (category text, valid boolean, checked bigint, first_bad_id bigint)
language plpgsql
stable
set search_path = ''
as $$
declare
  cat text;
  e audit.entries;
  expected_prev bytea;
  expected_seq bigint;
  cp record;
begin
  foreach cat in array array['business', 'security'] loop
    category := cat; valid := true; checked := 0; first_bad_id := null;
    expected_prev := null;
    for e in select * from audit.entries x where x.category = cat order by x.seq loop
      if expected_prev is null then
        -- First remaining entry: it must follow genesis or the latest checkpoint.
        select c.through_seq, c.last_hash into cp
        from audit.checkpoints c where c.category = cat
        order by c.through_seq desc limit 1;
        expected_seq := coalesce(cp.through_seq, 0) + 1;
        expected_prev := coalesce(cp.last_hash, audit.genesis_hash());
      end if;
      checked := checked + 1;
      if e.seq <> expected_seq or e.prev_hash <> expected_prev or e.hash <> audit.entry_hash(e) then
        valid := false; first_bad_id := e.id;
        exit;
      end if;
      expected_prev := e.hash;
      expected_seq := e.seq + 1;
    end loop;
    return next;
  end loop;
end;
$$;

-- Nightly job: verify, and record a security event naming the first bad entry.
-- (Alert delivery to admins and the owner is wired in task 4.11.)
create or replace function audit.verify_chain_job()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  ok boolean := true;
begin
  for r in select * from audit.verify_chain() loop
    if not r.valid then
      ok := false;
      perform audit.write('audit_chain_broken', null, null, 'audit.entries:' || r.first_bad_id,
                          null, jsonb_build_object('category', r.category, 'first_bad_id', r.first_bad_id),
                          'security');
    end if;
  end loop;
  return ok;
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention: business 1 year, security 2 years.
-- ---------------------------------------------------------------------------
create or replace function audit.apply_retention(p_now timestamptz default now())
returns table (category text, deleted bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  cat text;
  keep interval;
  last_e record;
  n bigint;
begin
  foreach cat in array array['business', 'security'] loop
    keep := case cat when 'business' then interval '1 year' else interval '2 years' end;
    perform pg_advisory_xact_lock(hashtext('audit.chain:' || cat));

    -- Delete only the oldest, contiguous run of expired entries: stop at the first
    -- entry still within its retention period, so nothing unexpired is ever removed.
    select x.seq, x.hash into last_e
    from audit.entries x
    where x.category = cat
      and x.occurred_at < p_now - keep
      and x.seq < coalesce((select min(y.seq) from audit.entries y
                            where y.category = cat and y.occurred_at >= p_now - keep),
                           9223372036854775807)
    order by x.seq desc limit 1;

    category := cat; deleted := 0;
    if last_e.seq is not null then
      perform set_config('audit.retention', 'on', true);
      delete from audit.entries x where x.category = cat and x.seq <= last_e.seq;
      get diagnostics n = row_count;
      perform set_config('audit.retention', 'off', true);
      insert into audit.checkpoints (category, through_seq, last_hash, deleted_count)
      values (cat, last_e.seq, last_e.hash, n);
      deleted := n;
    end if;
    return next;
  end loop;
end;
$$;

revoke execute on all functions in schema audit from public;
grant execute on function audit.write(text, uuid, uuid, text, jsonb, jsonb, text) to service_role;

-- Nightly jobs (pg_cron runs in UTC).
select cron.schedule('audit-retention', '7 2 * * *', 'select audit.apply_retention()');
select cron.schedule('audit-verify-chain', '17 2 * * *', 'select audit.verify_chain_job()');

-- ---------------------------------------------------------------------------
-- Admin read access (back-office), paginated by id.
-- ---------------------------------------------------------------------------
create or replace function public.admin_audit_entries(
  p_category  text default null,
  p_event     text default null,
  p_actor     uuid default null,
  p_from      timestamptz default null,
  p_to        timestamptz default null,
  p_before_id bigint default null,
  p_limit     int default 50)
returns table (id bigint, category text, occurred_at timestamptz, event text, actor_id uuid,
               device_id uuid, target text, before jsonb, after jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return query
    select e.id, e.category, e.occurred_at, e.event, e.actor_id, e.device_id, e.target, e.before, e.after
    from audit.entries e
    where (p_category is null or e.category = p_category)
      and (p_event is null or e.event = p_event)
      and (p_actor is null or e.actor_id = p_actor)
      and (p_from is null or e.occurred_at >= p_from)
      and (p_to is null or e.occurred_at < p_to)
      and (p_before_id is null or e.id < p_before_id)
    order by e.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke execute on function public.admin_audit_entries(text, text, uuid, timestamptz, timestamptz, bigint, int)
  from public, anon;
grant execute on function public.admin_audit_entries(text, text, uuid, timestamptz, timestamptz, bigint, int)
  to authenticated;
