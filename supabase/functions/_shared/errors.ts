/**
 * Error reporting for the Edge Functions (task 1.13; observability spec, "Error and
 * crash tracking"): unexpected errors go to the dartclub-functions Sentry project
 * with environment and release tags, after the same redaction as the apps. No user,
 * IP address, request, headers or body is ever attached.
 *
 * Without SENTRY_DSN (local stack, tests) nothing is sent.
 */
import * as Sentry from '@sentry/deno';
import { redact, scrubString } from './redact.ts';

type Env = { get(name: string): string | undefined };
type Obj = Record<string, unknown>;

/** The part of the Sentry SDK used here, so tests can pass a fake. */
export interface ErrorSdk {
  init(options: Obj): void;
  setTag(key: string, value: string): void;
  captureException(error: unknown, hint?: { tags?: Record<string, string> }): string;
  flush(timeoutMs?: number): Promise<boolean>;
}

/** Keeps the isolate alive until the report is sent (Supabase's EdgeRuntime.waitUntil). */
export type WaitUntil = (promise: Promise<unknown>) => void;

export type ReportError = (error: unknown) => void;

interface ScrubbableEvent {
  message?: string;
  exception?: { values?: { value?: string }[] };
  breadcrumbs?: { message?: string; data?: object }[];
  extra?: object;
  contexts?: object;
  tags?: object;
}

/** A copy of `event` that is safe to send: no user or request, every string redacted. */
export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  const out = { ...event } as T & Obj;
  delete out.user;
  delete out.request;
  if (event.message !== undefined) out.message = scrubString(event.message);
  if (event.exception?.values) {
    out.exception = {
      ...event.exception,
      values: event.exception.values.map((v) =>
        v.value === undefined ? v : { ...v, value: scrubString(v.value) },
      ),
    };
  }
  if (event.breadcrumbs) out.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  if (event.extra) out.extra = redact(event.extra) as Obj;
  if (event.contexts) out.contexts = redact(event.contexts) as Obj;
  if (event.tags) out.tags = redact(event.tags) as Obj;
  return out;
}

export function scrubBreadcrumb<T extends { message?: string; data?: object }>(crumb: T): T {
  return {
    ...crumb,
    ...(crumb.message !== undefined ? { message: scrubString(crumb.message) } : {}),
    ...(crumb.data !== undefined ? { data: redact(crumb.data) as Obj } : {}),
  };
}

const environmentOf = (value: string | undefined) =>
  value === 'staging' || value === 'production' ? value : 'development';

const edgeWaitUntil: WaitUntil | undefined = (
  globalThis as { EdgeRuntime?: { waitUntil?: WaitUntil } }
).EdgeRuntime?.waitUntil?.bind((globalThis as { EdgeRuntime?: object }).EdgeRuntime);

/** Set up reporting for one function; returns a no-op without a DSN. */
export function createErrorReporter(
  functionName: string,
  env: Env,
  sdk: ErrorSdk = Sentry as unknown as ErrorSdk,
  waitUntil: WaitUntil | undefined = edgeWaitUntil,
): ReportError {
  const dsn = env.get('SENTRY_DSN');
  if (!dsn) return () => {};

  const environment = environmentOf(env.get('APP_ENV'));
  sdk.init({
    dsn,
    environment,
    release: env.get('APP_VERSION') || 'dev',
    sendDefaultPii: false,
    // The edge runtime lacks APIs some default integrations need (Supabase guidance).
    defaultIntegrations: false,
    // Client reports run a timer the edge runtime rejects (Deno.unrefTimer: "expected
    // f64"), which kills the function at startup.
    sendClientReports: false,
    tracesSampleRate: environment === 'development' ? 1 : 0.1,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
  sdk.setTag('function', functionName);

  return (error) => {
    sdk.captureException(error);
    // The isolate may stop right after the response: send before it does.
    const sent = sdk.flush(2000).catch(() => false);
    waitUntil?.(sent);
  };
}
