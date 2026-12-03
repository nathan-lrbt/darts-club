-- Sanity check that the pgTAP harness runs against the local database.
begin;
select plan(2);

select has_extension('pgtap', 'pgTAP is installed');
select is(current_setting('server_version_num')::int >= 170000, true, 'Postgres 17 or newer');

select * from finish();
rollback;
