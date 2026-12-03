-- Append-only, hash-chained audit log (task 4.0).
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
create function tests.create_user(p_email text, p_role public.user_role default 'player')
returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, email_confirmed_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', p_email,
          '{"first_name":"F","last_name":"L","birthdate":"2000-01-01","terms_version":"t","privacy_version":"p"}', now());
  update public.profiles set role = p_role where id = uid;
  return uid;
end $$;
create function tests.login(uid uuid, p_aal text default 'aal1') returns void language plpgsql as $$
declare sid uuid := gen_random_uuid(); r text;
begin
  set local role postgres;
  select role::text into r from public.profiles where id = uid;
  insert into auth.sessions (id, user_id, aal) values (sid, uid, p_aal::auth.aal_level);
  insert into public.verified_sessions (session_id, user_id, method) values (sid, uid, 'email_code');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated',
    'aal', p_aal, 'session_id', sid, 'app_role', r, 'app_status', 'active')::text, true);
  set local role authenticated;
end $$;
create function tests.logout() returns void language plpgsql as $$
begin set local role postgres; perform set_config('request.jwt.claims', '', true); end $$;
grant usage on schema tests to anon, authenticated;
grant execute on all functions in schema tests to anon, authenticated;

select tests.create_user('ada@example.test', 'admin') as ada \gset
select tests.create_user('sam@example.test', 'staff') as sam \gset
select tests.create_user('pia@example.test', 'player') as pia \gset

-- ---------------------------------------------------------------------------
-- Structure and privileges
-- ---------------------------------------------------------------------------
select has_table('audit', 'entries', 'audit.entries exists');
select has_table('audit', 'checkpoints', 'audit.checkpoints exists');
select ok(not has_schema_privilege('authenticated', 'audit', 'usage')
          and not has_schema_privilege('anon', 'audit', 'usage'),
  'API users cannot reach the audit schema');
select ok(not has_table_privilege('service_role', 'audit.entries', 'select, update, delete'),
  'even the service role cannot read, update or delete entries directly');
select ok(not has_function_privilege('authenticated', 'audit.write(text, uuid, uuid, text, jsonb, jsonb, text)', 'execute'),
  'API users cannot call audit.write');
select ok(has_function_privilege('service_role', 'audit.write(text, uuid, uuid, text, jsonb, jsonb, text)', 'execute'),
  'server functions (service role) can call audit.write');
select results_eq($$ select count(*)::int from cron.job where jobname in ('audit-retention', 'audit-verify-chain') $$,
  array[2], 'retention and verification are scheduled nightly');

-- ---------------------------------------------------------------------------
-- Retention (run first). Other migrations may already have written entries, so
-- the job is run with a future "now" instead of back-dating entries.
-- ---------------------------------------------------------------------------
select audit.write('recent.business', :'ada', null, null, null, '{"k":1}', 'business');
select audit.write('recent.security', :'ada', null, null, null, null, 'security');
select count(*) as n_business from audit.entries where category = 'business' \gset
select max(seq) as last_business from audit.entries where category = 'business' \gset

select results_eq($$ select category, deleted from audit.apply_retention(now() + interval '13 months') order by 1 $$,
  format($$ values ('business'::text, %s::bigint), ('security'::text, 0::bigint) $$, :n_business),
  'apply_retention deletes business entries older than 1 year, keeps 13-month-old security events');
select results_eq($$ select count(*)::int from audit.entries where event = 'recent.security' $$, array[1],
  'the security event is still present');
select results_eq($$ select category, through_seq from audit.checkpoints $$,
  format($$ values ('business'::text, %s::bigint) $$, :last_business),
  'retention records a checkpoint with the last deleted entry');
select ok((select bool_and(valid) from audit.verify_chain()), 'verify_chain: the chain stays verifiable after retention');
select results_eq($$ select category, deleted from audit.apply_retention(now() + interval '13 months') order by 1 $$,
  $$ values ('business'::text, 0::bigint), ('security'::text, 0::bigint) $$,
  'a second run deletes nothing');
select results_eq('select count(*)::int from audit.checkpoints', array[1], 'and adds no checkpoint');

-- An out-of-order (back-dated) entry after a recent one is never deleted early.
insert into audit.entries (category, event, occurred_at) values ('security', 'backdated.sec', now() - interval '3 years');
select results_eq($$ select deleted from audit.apply_retention(now()) where category = 'security' $$,
  array[0::bigint], 'retention stops at the first entry still within its retention period');

-- ---------------------------------------------------------------------------
-- Writing and chaining (audit.write, audit.chain_entry)
-- ---------------------------------------------------------------------------
select audit.write('booking.cancelled', :'sam', null, 'booking:42', '{"status":"confirmed"}', '{"status":"cancelled"}') as b1 \gset
select audit.write('role.changed', :'ada', null, 'profile:x', '{"role":"player"}', '{"role":"staff"}', 'security') as s1 \gset
select audit.write('pin.locked', null, gen_random_uuid(), 'profile:y', null, null, 'security') as s2 \gset

select results_eq(format('select category, event, actor_id::text, target from audit.entries where id = %s', :b1),
  format($$ values ('business'::text, 'booking.cancelled'::text, %L::text, 'booking:42'::text) $$, :'sam'),
  'audit.write stores the entry with business as the default category');
select is((select prev_hash from audit.entries where id = :b1),
  (select last_hash from audit.checkpoints where category = 'business'),
  'chain_entry links the first entry of an emptied chain to the checkpoint');
select is((select seq from audit.entries where id = :b1), (:last_business + 1)::bigint, 'seq continues the chain after the checkpoint');
select is((select prev_hash from audit.entries where id = :s2), (select hash from audit.entries where id = :s1),
  'the security chain is linked separately');
select is((select hash from audit.entries e where id = :s1), (select audit.entry_hash(e) from audit.entries e where id = :s1),
  'entry_hash recomputes the stored hash');
select isnt(audit.genesis_hash(), null, 'genesis_hash is defined');

-- A forged hash or seq supplied on insert is replaced by the trigger.
insert into audit.entries (category, event, seq, prev_hash, hash)
values ('business', 'forged.attempt', 999, '\x01', '\x02');
select ok((select seq <> 999 and hash <> '\x02'::bytea from audit.entries where event = 'forged.attempt'),
  'a client-supplied seq or hash is overwritten');
select ok((select bool_and(valid) from audit.verify_chain()), 'verify_chain: an untouched log is valid');
select results_eq('select count(*)::int from audit.verify_chain() where checked > 0', array[2], 'both chains are checked');

-- ---------------------------------------------------------------------------
-- Append-only (audit.block_changes)
-- ---------------------------------------------------------------------------
select throws_ok(format('update audit.entries set event = %L where id = %s', 'edited', :b1),
  '42501', 'audit_log_append_only', 'an update is refused even for the database owner');
select throws_ok(format('delete from audit.entries where id = %s', :b1),
  '42501', 'audit_log_append_only', 'a delete is refused even for the database owner');
select throws_ok('truncate audit.entries', '42501', 'audit_log_append_only', 'truncate is refused');
select throws_ok('delete from audit.checkpoints', '42501', 'audit_log_append_only', 'checkpoints cannot be deleted');
select throws_ok($$ update audit.checkpoints set deleted_count = 0 $$, '42501', 'audit_log_append_only',
  'checkpoints cannot be updated');

select tests.login(:'ada', 'aal2');
select throws_ok('delete from audit.entries', '42501', null, 'an admin cannot delete audit entries through the API');
select throws_ok($$ update audit.entries set event = 'x' $$, '42501', null, 'an admin cannot update audit entries through the API');
select tests.logout();

-- ---------------------------------------------------------------------------
-- Admin read RPC (public.admin_audit_entries)
-- ---------------------------------------------------------------------------
select tests.login(:'ada', 'aal2');
select ok((select count(*) from public.admin_audit_entries()) >= 5, 'admin_audit_entries: an admin at aal2 reads entries');
select results_eq($$ select distinct category from public.admin_audit_entries(p_category => 'security') $$,
  array['security'], 'admin_audit_entries filters by category');
select results_eq($$ select count(*)::int from public.admin_audit_entries(p_limit => 2) $$, array[2],
  'admin_audit_entries paginates');
select tests.login(:'ada', 'aal1');
select throws_ok('select * from public.admin_audit_entries()', '42501', 'not_authorized',
  'an admin without the second factor is refused');
select tests.login(:'sam', 'aal2');
select throws_ok('select * from public.admin_audit_entries()', '42501', 'not_authorized', 'staff are refused');
select tests.login(:'pia', 'aal1');
select throws_ok('select * from public.admin_audit_entries()', '42501', 'not_authorized', 'players are refused');
select tests.logout();
set local role anon;
select throws_ok('select * from public.admin_audit_entries()', '42501', null, 'anonymous callers are refused');
set local role postgres;

-- ---------------------------------------------------------------------------
-- Tampering detection (last: it breaks the chain on purpose)
-- ---------------------------------------------------------------------------
alter table audit.entries disable trigger entries_append_only;
update audit.entries set after = '{"status":"refunded"}' where id = :b1;
alter table audit.entries enable trigger entries_append_only;

select results_eq($$ select valid, first_bad_id from audit.verify_chain() where category = 'business' $$,
  format('values (false, %s::bigint)', :b1), 'verify_chain detects an altered entry and names it');
select results_eq($$ select valid from audit.verify_chain() where category = 'security' $$,
  array[true], 'the other chain is still valid');

alter table audit.entries disable trigger entries_append_only;
delete from audit.entries where id = :s1;
alter table audit.entries enable trigger entries_append_only;
select results_eq($$ select valid, first_bad_id from audit.verify_chain() where category = 'security' $$,
  format('values (false, %s::bigint)', :s2), 'verify_chain detects a deleted entry');

select is(audit.verify_chain_job(), false, 'verify_chain_job reports the broken chain');
select results_eq($$ select count(*)::int from audit.entries where event = 'audit_chain_broken' and category = 'security' $$,
  array[2], 'verify_chain_job writes an audit_chain_broken security event per broken chain');
select ok(not has_function_privilege('authenticated', 'audit.verify_chain_job()', 'execute')
          and not has_function_privilege('authenticated', 'audit.apply_retention(timestamptz)', 'execute'),
  'API users cannot run the verification or retention jobs');

select * from finish();
rollback;
