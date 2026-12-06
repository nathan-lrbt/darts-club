import { assertEquals } from '@std/assert';
import { createErrorReporter, type ErrorSdk, scrubBreadcrumb, scrubEvent } from './errors.ts';
import { REDACTED, redact } from './redact.ts';

const env = (values: Record<string, string>) => ({ get: (name: string) => values[name] });

function fakeSdk(flush: () => Promise<boolean> = async () => true) {
  const calls: { init?: Record<string, unknown>; tags: string[][]; captured: unknown[] } = {
    tags: [],
    captured: [],
  };
  const sdk: ErrorSdk = {
    init: (options) => void (calls.init = options),
    setTag: (key, value) => void calls.tags.push([key, value]),
    captureException: (error) => (calls.captured.push(error), 'event-id'),
    flush,
  };
  return { sdk, calls };
}

Deno.test('without a DSN nothing is set up or sent', () => {
  const { sdk, calls } = fakeSdk();
  const report = createErrorReporter('health', env({ APP_ENV: 'staging' }), sdk);
  report(new Error('x'));
  assertEquals(calls, { tags: [], captured: [] });
});

Deno.test(
  'with a DSN: environment, release, no PII, 10% tracing and the function tag',
  async () => {
    const { sdk, calls } = fakeSdk();
    const waited: Promise<unknown>[] = [];
    const report = createErrorReporter(
      'verify-device',
      env({
        SENTRY_DSN: 'https://k@o1.ingest.de.sentry.io/2',
        APP_ENV: 'staging',
        APP_VERSION: 'abc',
      }),
      sdk,
      (p) => void waited.push(p),
    );
    const init = calls.init!;
    assertEquals(
      [init.dsn, init.environment, init.release, init.sendDefaultPii, init.defaultIntegrations],
      ['https://k@o1.ingest.de.sentry.io/2', 'staging', 'abc', false, false],
    );
    assertEquals(init.tracesSampleRate, 0.1);
    assertEquals(init.sendClientReports, false);
    assertEquals([init.beforeSend, init.beforeBreadcrumb], [scrubEvent, scrubBreadcrumb]);
    assertEquals(calls.tags, [['function', 'verify-device']]);

    const error = new Error('boom');
    report(error);
    assertEquals(calls.captured, [error]);
    assertEquals(waited.length, 1);
    assertEquals(await waited[0], true);
  },
);

Deno.test('an unknown environment counts as development, the release defaults to dev', () => {
  const { sdk, calls } = fakeSdk();
  createErrorReporter('health', env({ SENTRY_DSN: 'https://k@x/1' }), sdk, undefined);
  assertEquals([calls.init!.environment, calls.init!.release], ['development', 'dev']);
  assertEquals(calls.init!.tracesSampleRate, 1);
});

Deno.test('a failed send is swallowed, and works without waitUntil', async () => {
  let flushed: Promise<boolean> | undefined;
  const { sdk } = fakeSdk(() => (flushed = Promise.reject(new Error('offline'))));
  const waited: Promise<unknown>[] = [];
  createErrorReporter(
    'health',
    env({ SENTRY_DSN: 'https://k@x/1' }),
    sdk,
    (p) => void waited.push(p),
  )(new Error('x'));
  assertEquals(await waited[0], false);
  await flushed!.catch(() => {});
  createErrorReporter(
    'health',
    env({ SENTRY_DSN: 'https://k@x/1' }),
    fakeSdk().sdk,
    undefined,
  )(new Error('y'));
});

Deno.test('events lose user and request, and every string is redacted', () => {
  const event = {
    user: { id: 'u1', email: 'a@b.ch', ip_address: '1.2.3.4' },
    request: { url: 'https://x/f?token=abc', headers: { authorization: 'Bearer abc' } },
    message: 'failed for a@b.ch',
    exception: { values: [{ type: 'Error', value: 'mail to a@b.ch failed' }, { type: 'Error' }] },
    breadcrumbs: [{ message: 'GET /x?code=123', data: { email: 'a@b.ch' } }, { category: 'x' }],
    extra: { code: '123456' },
    contexts: { runtime: { name: 'deno' } },
    tags: { function: 'verify-device' },
    level: 'error',
  };
  const out = scrubEvent(event) as Record<string, unknown>;
  assertEquals('user' in out || 'request' in out, false);
  assertEquals(out.message, `failed for ${REDACTED}`);
  assertEquals(out.exception, {
    values: [{ type: 'Error', value: `mail to ${REDACTED} failed` }, { type: 'Error' }],
  });
  assertEquals(out.breadcrumbs, [
    { message: `GET /x?code=${REDACTED}`, data: { email: REDACTED } },
    { category: 'x' },
  ]);
  assertEquals(out.extra, { code: REDACTED });
  assertEquals(out.contexts, { runtime: { name: 'deno' } });
  assertEquals(out.tags, { function: 'verify-device' });
  assertEquals(out.level, 'error');
  assertEquals(event.message, 'failed for a@b.ch');
  assertEquals(scrubEvent({}), {});
});

Deno.test('redact handles errors, dates, arrays, cycles and depth', () => {
  const cycle: Record<string, unknown> = { a: 1 };
  cycle.self = cycle;
  let deep: Record<string, unknown> = { v: 1 };
  for (let i = 0; i < 10; i++) deep = { d: deep };
  const mail = new Error('to a@b.ch');
  const redacted = redact(mail) as { name: string; message: string; stack: string };
  assertEquals([redacted.name, redacted.message], ['Error', `to ${REDACTED}`]);
  assertEquals(redacted.stack.includes('a@b.ch'), false);
  const noStack = new Error('x');
  noStack.stack = undefined;
  assertEquals(redact(noStack), { name: 'Error', message: 'x' });
  assertEquals(redact(new Date(0)), '1970-01-01T00:00:00.000Z');
  assertEquals(redact([{ accessToken: 't' }, 2, null]), [{ accessToken: REDACTED }, 2, null]);
  assertEquals(redact(cycle), { a: 1, self: '[Circular]' });
  assertEquals(JSON.stringify(redact(deep)).includes('[Truncated]'), true);
  assertEquals(
    redact('Bearer abc.def eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl'),
    `Bearer ${REDACTED} ${REDACTED}`,
  );
});

Deno.test('the redaction is the same file as packages/shared (copy kept in sync)', async () => {
  const shared = await Deno.readTextFile('../../packages/shared/src/logging/redact.ts');
  const local = await Deno.readTextFile('_shared/redact.ts');
  assertEquals(
    local,
    shared,
    'supabase/functions/_shared/redact.ts must equal packages/shared/src/logging/redact.ts: copy it again',
  );
});
