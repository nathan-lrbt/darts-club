import { redact } from './redact';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LoggerOptions {
  /** Name of the emitting service, e.g. "admin" or "fn:verify-device". */
  service: string;
  /** Minimum level written. Production must use "info" or higher. */
  level?: LogLevel;
  /** Where JSON lines go. Defaults to the console. */
  sink?: (line: string, level: LogLevel) => void;
  /** Clock, injectable for tests. */
  now?: () => Date;
  /** Context added to every line (requestId, userId…). */
  context?: LogFields;
}

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** A logger that adds `fields` (e.g. requestId, userId) to every line. */
  child(fields: LogFields): Logger;
  /** Start a timer; calling the result logs `event` with `durationMs`. */
  time(event: string, fields?: LogFields): (extra?: LogFields) => void;
}

const consoleSink = (line: string, level: LogLevel): void => {
  if (level === 'error' || level === 'warn') console.error(line);
  // eslint-disable-next-line no-console -- stdout is the log transport
  else console.log(line);
};

/** Create a JSON-lines logger. Every line is redacted before it is written. */
export function createLogger(options: LoggerOptions): Logger {
  const {
    service,
    level = 'info',
    sink = consoleSink,
    now = () => new Date(),
    context = {},
  } = options;
  const min = LEVEL_ORDER[level];

  const write = (lvl: LogLevel, event: string, fields: LogFields = {}): void => {
    if (LEVEL_ORDER[lvl] < min) return;
    const entry = {
      ts: now().toISOString(),
      level: lvl,
      service,
      event,
      ...(redact({ ...context, ...fields }) as LogFields),
    };
    sink(JSON.stringify(entry), lvl);
  };

  return {
    debug: (event, fields) => write('debug', event, fields),
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
    child: (fields) => createLogger({ ...options, context: { ...context, ...fields } }),
    time: (event, fields = {}) => {
      const start = now().getTime();
      return (extra = {}) =>
        write('info', event, { ...fields, ...extra, durationMs: now().getTime() - start });
    },
  };
}

/** Request ID from an incoming `x-request-id` header, or a new random one. */
export function requestIdFrom(header: string | null | undefined): string {
  if (header && /^[A-Za-z0-9-]{8,128}$/.test(header)) return header;
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
