/**
 * Fails when a database function or RLS policy in the project's schemas is not
 * referenced by any pgTAP test file in supabase/tests/database.
 *
 * Usage: pnpm db:test-coverage   (local stack must be running; DB_URL overrides the default)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { describeObject, findUntested, type DbObject } from './db-test-coverage';

const DB_URL = process.env.DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const SCHEMAS = ['public', 'app', 'audit'];
const TEST_DIR = join(import.meta.dirname, '..', 'supabase', 'tests', 'database');

async function main(): Promise<void> {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    const functions = await sql<{ schema: string; name: string }[]>`
      select n.nspname as schema, p.proname as name
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = any(${SCHEMAS})
        and not exists (                       -- skip functions owned by extensions
          select 1 from pg_depend d
          where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
      group by 1, 2`;
    const policies = await sql<{ schema: string; table: string; name: string }[]>`
      select schemaname as schema, tablename as table, policyname as name
      from pg_policies where schemaname = any(${SCHEMAS})`;

    const objects: DbObject[] = [
      ...functions.map((f) => ({ kind: 'function' as const, ...f })),
      ...policies.map((p) => ({ kind: 'policy' as const, ...p })),
    ];
    const sources = readdirSync(TEST_DIR)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => readFileSync(join(TEST_DIR, f), 'utf8'));

    const untested = findUntested(objects, sources);
    console.log(`Checked ${functions.length} functions and ${policies.length} policies.`);
    if (untested.length > 0) {
      console.error('Not referenced by any pgTAP test:');
      for (const o of untested) console.error(`  - ${describeObject(o)}`);
      process.exitCode = 1;
    } else {
      console.log('Every function and policy is referenced by at least one pgTAP test.');
    }
  } finally {
    await sql.end();
  }
}

await main();
