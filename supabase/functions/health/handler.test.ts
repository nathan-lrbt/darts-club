import { assertEquals } from '@std/assert';
import { createHandler, type Deps } from './handler.ts';

function deps(ping: Deps['ping']) {
  const logs: { message: string; details?: Record<string, unknown> }[] = [];
  const reported: unknown[] = [];
  const d: Deps = {
    ping,
    version: 'abc123',
    log: (message, details) => logs.push({ message, details }),
    reportError: (error) => void reported.push(error),
  };
  return { d, logs, reported };
}
const ok: Deps['ping'] = async () => {};

Deno.test('a reachable database answers 200 with only the status and the version', async () => {
  const res = await createHandler(deps(ok).d)(new Request('http://x/health'));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('cache-control'), 'no-store');
  assertEquals(await res.json(), { status: 'ok', version: 'abc123' });
});

Deno.test('a failing database answers 503 without the error, and logs it', async () => {
  const failure = new Error('connection refused to db.internal:5432');
  const { d, logs, reported } = deps(async () => {
    throw failure;
  });
  const res = await createHandler(d)(new Request('http://x/health'));
  assertEquals(res.status, 503);
  const body = await res.json();
  assertEquals(body, { status: 'error', version: 'abc123' });
  assertEquals(JSON.stringify(body).includes('db.internal'), false);
  assertEquals(logs, [
    {
      message: 'health check failed',
      details: { error: 'Error: connection refused to db.internal:5432' },
    },
  ]);
  assertEquals(reported, [failure]);
});

Deno.test('a database slower than the timeout answers 503 (timeout)', async () => {
  const { d, logs, reported } = deps(
    (signal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted'))),
      ),
  );
  const res = await createHandler(d, 10)(new Request('http://x/health'));
  assertEquals(res.status, 503);
  assertEquals(logs[0]?.details, { error: 'timeout' });
  assertEquals((reported[0] as Error).message, 'health check: database did not answer in time');
  await res.body?.cancel();
});

Deno.test('HEAD answers the status without a body', async () => {
  const res = await createHandler(deps(ok).d)(new Request('http://x/health', { method: 'HEAD' }));
  assertEquals(res.status, 200);
  assertEquals(await res.text(), '');
});

Deno.test('other methods are refused', async () => {
  const res = await createHandler(deps(ok).d)(new Request('http://x/health', { method: 'POST' }));
  assertEquals(res.status, 405);
  assertEquals(res.headers.get('allow'), 'GET, HEAD');
});
