-- Sanity check that the pgTAP harness runs against the local database.
begin;
-- Run as postgres, as on the local stack (on a hosted project the CLI connects as a
-- temporary login role); pgTAP is created inside the transaction if missing.
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

select has_extension('pgtap', 'pgTAP is installed');
select is(current_setting('server_version_num')::int >= 170000, true, 'Postgres 17 or newer');

select * from finish();
rollback;
