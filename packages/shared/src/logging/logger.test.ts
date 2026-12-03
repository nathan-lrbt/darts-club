import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger, requestIdFrom, type LogLevel } from './logger';
import { REDACTED } from './redact';

function capture(level: LogLevel = 'info') {
  const lines: { line: Record<string, unknown>; level: LogLevel }[] = [];
  let t = 1_000;
  const logger = createLogger({
    service: 'test',
    level,
    now: () => new Date(t),
    sink: (line, lvl) => lines.push({ line: JSON.parse(line), level: lvl }),
  });
  return { logger, lines, advance: (ms: number) => (t += ms) };
}

describe('createLogger', () => {
  it('writes one redacted JSON line per event', () => {
    const { logger, lines } = capture();
    logger.info('signup.failed', { userId: 'u-1', email: 'x@y.ch', reason: 'mail x@y.ch bounced' });
    expect(lines).toEqual([
      {
        level: 'info',
        line: {
          ts: new Date(1_000).toISOString(),
          level: 'info',
          service: 'test',
          event: 'signup.failed',
          userId: 'u-1',
          email: REDACTED,
          reason: `mail ${REDACTED} bounced`,
        },
      },
    ]);
  });

  it('drops lines below the minimum level', () => {
    const { logger, lines } = capture('warn');
    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    logger.error('d');
    expect(lines.map((l) => l.line.event)).toEqual(['c', 'd']);
  });

  it('defaults to info, hiding debug lines', () => {
    const lines: string[] = [];
    const logger = createLogger({ service: 's', sink: (line) => lines.push(line) });
    logger.debug('hidden');
    logger.info('shown');
    expect(lines).toHaveLength(1);
  });

  it('adds child context to every line', () => {
    const { logger, lines } = capture();
    const child = logger.child({ requestId: 'req-12345678', userId: 'u-2' });
    child.warn('booking.rejected', { token: 'secret-value' });
    expect(lines[0]?.line).toMatchObject({
      requestId: 'req-12345678',
      userId: 'u-2',
      token: REDACTED,
    });
  });

  it('measures durations', () => {
    const { logger, lines, advance } = capture();
    const done = logger.time('request', { route: '/api/health' });
    advance(42);
    done({ status: 200 });
    expect(lines[0]?.line).toMatchObject({
      event: 'request',
      route: '/api/health',
      status: 200,
      durationMs: 42,
    });
  });

  describe('default console sink', () => {
    afterEach(() => vi.restoreAllMocks());

    it('sends info to stdout and warnings/errors to stderr', () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const logger = createLogger({ service: 's' });
      logger.info('i');
      logger.warn('w');
      logger.error('e');
      expect(log).toHaveBeenCalledTimes(1);
      expect(err).toHaveBeenCalledTimes(2);
    });
  });
});

describe('requestIdFrom', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reuses a well-formed incoming id', () => {
    expect(requestIdFrom('abcd-1234-efgh')).toBe('abcd-1234-efgh');
  });

  it('generates a new id for missing or malformed headers', () => {
    expect(requestIdFrom(null)).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFrom('bad id with spaces; drop table')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('falls back when crypto.randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', undefined);
    expect(requestIdFrom(undefined)).toMatch(/^req-[a-z0-9]+-[a-z0-9]+$/);
  });
});
