/**
 * Shared error-tracking rules (observability spec, "Error and crash tracking"):
 * only the opaque user ID may be attached, no IP address, no request bodies,
 * cookies or headers, and every string goes through the same redaction as logs.
 *
 * Structural types keep this package free of any Sentry dependency; each app
 * passes these functions to its own SDK's init().
 */
import { redact, scrubString } from '../logging/redact';

type Obj = Record<string, unknown>;

// Loose shapes so SDK event types (which have no index signature) fit.
export interface ScrubbableEvent {
  user?: object | null;
  request?: object | null;
  message?: string;
  exception?: { values?: { value?: string }[] };
  breadcrumbs?: ScrubbableBreadcrumb[];
  extra?: object;
  contexts?: object;
  tags?: object;
}

export interface ScrubbableBreadcrumb {
  message?: string;
  data?: object;
}

/** Keep only the user's opaque ID (never email, IP or name). */
function scrubUser(user: object | null | undefined): Obj | undefined {
  const id = (user as Obj | null | undefined)?.id;
  return typeof id === 'string' || typeof id === 'number' ? { id: String(id) } : undefined;
}

/** Keep method and a redacted URL; drop body, cookies, headers and query string. */
function scrubRequest(raw: object | null | undefined): Obj | undefined {
  if (!raw) return undefined;
  const request = raw as Obj;
  const out: Obj = {};
  if (typeof request.method === 'string') out.method = request.method;
  if (typeof request.url === 'string') out.url = scrubString(request.url);
  return out;
}

export function scrubBreadcrumb<T extends ScrubbableBreadcrumb>(crumb: T): T {
  return {
    ...crumb,
    ...(crumb.message !== undefined ? { message: scrubString(crumb.message) } : {}),
    ...(crumb.data !== undefined ? { data: redact(crumb.data) as Obj } : {}),
  };
}

/** Return a copy of `event` that is safe to send. Never mutates the input. */
export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const out = { ...event } as ScrubbableEvent & Obj;
  out.user = scrubUser(event.user);
  if (out.user === undefined) delete out.user;
  if ('request' in event) {
    out.request = scrubRequest(event.request);
    if (out.request === undefined) delete out.request;
  }
  if (event.message !== undefined) out.message = scrubString(event.message);
  if (event.exception?.values) {
    out.exception = {
      ...event.exception,
      values: event.exception.values.map((v) => ({
        ...v,
        ...(v.value !== undefined ? { value: scrubString(v.value) } : {}),
      })),
    };
  }
  if (event.breadcrumbs) out.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  if (event.extra) out.extra = redact(event.extra) as Obj;
  if (event.contexts) out.contexts = redact(event.contexts) as Obj;
  if (event.tags) out.tags = redact(event.tags) as Obj;
  return out as T;
}

export type AppEnvironment = 'development' | 'staging' | 'production';

export interface ErrorTrackingConfig {
  dsn: string | undefined;
  environment: AppEnvironment;
  release: string;
}

/**
 * Options common to every SDK. Tracing samples 10% outside development.
 * Without a DSN (local development, tests) the SDK stays disabled.
 */
export function baseErrorTrackingOptions({ dsn, environment, release }: ErrorTrackingConfig) {
  return {
    dsn,
    enabled: Boolean(dsn),
    environment,
    release,
    sendDefaultPii: false,
    tracesSampleRate: environment === 'development' ? 1 : 0.1,
    beforeSend: <T extends ScrubbableEvent>(event: T): T => scrubEvent(event),
    beforeBreadcrumb: <T extends ScrubbableBreadcrumb>(crumb: T): T => scrubBreadcrumb(crumb),
  };
}

/** Parse an environment name, defaulting to development. */
export function parseEnvironment(value: string | undefined): AppEnvironment {
  return value === 'staging' || value === 'production' ? value : 'development';
}
