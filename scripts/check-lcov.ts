/**
 * Fails when an lcov report is below a coverage threshold (lines and branches).
 * Deno's coverage reporter has no threshold option; the Edge Function tests use this.
 *
 * Usage: tsx scripts/check-lcov.ts <lcov.info> <minPercent>
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Counts {
  found: number;
  hit: number;
}

export interface LcovTotals {
  lines: Counts;
  branches: Counts;
}

export function parseLcov(text: string): LcovTotals {
  const totals: LcovTotals = { lines: { found: 0, hit: 0 }, branches: { found: 0, hit: 0 } };
  for (const line of text.split('\n')) {
    const [key, value] = line.split(':');
    const n = Number(value);
    if (key === 'LF') totals.lines.found += n;
    else if (key === 'LH') totals.lines.hit += n;
    else if (key === 'BRF') totals.branches.found += n;
    else if (key === 'BRH') totals.branches.hit += n;
  }
  return totals;
}

export const percent = ({ found, hit }: Counts): number =>
  found === 0 ? 100 : (hit / found) * 100;

/** Returns the process exit code: 0 when both totals reach the threshold. */
export function main(
  args: string[],
  readFile: (path: string) => string = (p) => readFileSync(p, 'utf8'),
  out: { log: (m: string) => void; error: (m: string) => void } = console,
): number {
  const [file, minText] = args;
  const min = Number(minText);
  if (!file || !Number.isFinite(min)) {
    out.error('Usage: check-lcov <lcov.info> <minPercent>');
    return 2;
  }
  const totals = parseLcov(readFile(file));
  out.log(
    `lines ${percent(totals.lines).toFixed(1)}%, branches ${percent(totals.branches).toFixed(1)}%`,
  );
  const failures = (['lines', 'branches'] as const)
    .filter((k) => percent(totals[k]) < min)
    .map((k) => `${k}: ${percent(totals[k]).toFixed(1)}% < ${min}%`);
  if (failures.length) {
    out.error(`Coverage below ${min}%:\n  ${failures.join('\n  ')}`);
    return 1;
  }
  return 0;
}

export const isEntryPoint = (argv1: string | undefined, moduleUrl: string): boolean =>
  argv1 !== undefined && fileURLToPath(moduleUrl) === argv1;

if (isEntryPoint(process.argv[1], import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
