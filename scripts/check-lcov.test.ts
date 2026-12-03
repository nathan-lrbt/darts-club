import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { isEntryPoint, main, parseLcov, percent } from './check-lcov';

const report = [
  'SF:a.ts',
  'LF:10',
  'LH:9',
  'BRF:4',
  'BRH:2',
  'end_of_record',
  'SF:b.ts',
  'LF:10',
  'LH:10',
  'end_of_record',
].join('\n');

describe('parseLcov', () => {
  it('sums line and branch counts across files', () => {
    expect(parseLcov(report)).toEqual({
      lines: { found: 20, hit: 19 },
      branches: { found: 4, hit: 2 },
    });
  });
});

describe('percent', () => {
  it('treats nothing to cover as fully covered', () => {
    expect(percent({ found: 0, hit: 0 })).toBe(100);
    expect(percent({ found: 4, hit: 1 })).toBe(25);
  });
});

describe('main', () => {
  const out = () => ({ log: vi.fn(), error: vi.fn() });

  it('passes when both totals reach the threshold', () => {
    const o = out();
    expect(main(['lcov.info', '50'], () => report, o)).toBe(0);
    expect(o.log).toHaveBeenCalledWith('lines 95.0%, branches 50.0%');
  });

  it('fails and names the totals below the threshold', () => {
    const o = out();
    expect(main(['lcov.info', '80'], () => report, o)).toBe(1);
    expect(o.error).toHaveBeenCalledWith('Coverage below 80%:\n  branches: 50.0% < 80%');
  });

  it('rejects missing arguments', () => {
    const o = out();
    expect(main([], () => '', o)).toBe(2);
    expect(main(['f', 'x'], () => '', o)).toBe(2);
  });

  it('reads the file by default', () => {
    expect(main([new URL(import.meta.url).pathname, '0'], undefined, out())).toBe(0);
  });
});

describe('isEntryPoint', () => {
  it('is true only when the module is the script being run', () => {
    const url = pathToFileURL('/repo/scripts/check-lcov.ts').href;
    expect(isEntryPoint('/repo/scripts/check-lcov.ts', url)).toBe(true);
    expect(isEntryPoint('/repo/other.ts', url)).toBe(false);
    expect(isEntryPoint(undefined, url)).toBe(false);
  });
});
