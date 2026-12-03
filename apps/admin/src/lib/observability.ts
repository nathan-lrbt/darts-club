import {
  baseErrorTrackingOptions,
  parseEnvironment,
  type AppEnvironment,
} from '@dartclub/shared/observability';

/**
 * The same image runs on staging and production, so the browser cannot rely on a
 * build-time environment: it is derived from the host name instead.
 */
export function environmentFromHostname(hostname: string): AppEnvironment {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.localhost'))
    return 'development';
  if (/^staging[.-]/.test(hostname)) return 'staging';
  return 'production';
}

/** Browser options: DSN and release are inlined at build time (both are public). */
export function clientErrorTrackingOptions(hostname: string) {
  return baseErrorTrackingOptions({
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment: environmentFromHostname(hostname),
    release: process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev',
  });
}

/** Server options: read at runtime from the container's environment. */
export function serverErrorTrackingOptions(env: Record<string, string | undefined> = process.env) {
  return baseErrorTrackingOptions({
    dsn: env.SENTRY_DSN,
    environment: parseEnvironment(env.APP_ENV),
    release: env.APP_VERSION ?? 'dev',
  });
}
