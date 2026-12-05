import { assertEquals, assertRejects } from '@std/assert';
import { stub } from '@std/testing/mock';
import { createDeps } from './deps.ts';

const env = (values: Record<string, string>) => ({ get: (k: string) => values[k] });
const baseEnv = {
  SUPABASE_URL: 'http://db.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
};

function fakeFetch(status: number, body: unknown) {
  const seen: { url: string; headers: Headers }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(input instanceof Request ? input.url : input),
      headers: new Headers(init?.headers),
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

Deno.test('ping calls health_ping with the service key', async () => {
  const { seen, fetchImpl } = fakeFetch(200, 1);
  await createDeps(env(baseEnv), fetchImpl).ping(new AbortController().signal);
  assertEquals(new URL(seen[0]!.url).pathname, '/rest/v1/rpc/health_ping');
  assertEquals(seen[0]!.headers.get('apikey'), 'service-key');
});

Deno.test('ping rejects on an API error or an unexpected answer', async () => {
  const signal = new AbortController().signal;
  const failing = fakeFetch(500, { message: 'db down' }).fetchImpl;
  await assertRejects(
    () => createDeps(env(baseEnv), failing).ping(signal),
    Error,
    'health_ping: db down',
  );
  const odd = fakeFetch(200, 2).fetchImpl;
  await assertRejects(() => createDeps(env(baseEnv), odd).ping(signal), Error, 'unexpected answer');
});

Deno.test('version comes from APP_VERSION, else "dev"', () => {
  assertEquals(createDeps(env({ ...baseEnv, APP_VERSION: 'abc' })).version, 'abc');
  assertEquals(createDeps(env(baseEnv)).version, 'dev');
});

Deno.test('log writes one JSON line to stderr', () => {
  const lines: unknown[] = [];
  const s = stub(console, 'error', (line: unknown) => void lines.push(line));
  try {
    createDeps(env(baseEnv)).log('health check failed', { error: 'timeout' });
  } finally {
    s.restore();
  }
  assertEquals(lines, [
    JSON.stringify({ level: 'error', message: 'health check failed', error: 'timeout' }),
  ]);
});

Deno.test('index serves the handler', async () => {
  const handlers: unknown[] = [];
  const s = stub(Deno, 'serve', ((handler: unknown) => {
    handlers.push(handler);
    return {} as Deno.HttpServer;
  }) as typeof Deno.serve);
  const envStub = stub(Deno.env, 'get', (k: string) => (baseEnv as Record<string, string>)[k]);
  try {
    await import('./index.ts');
  } finally {
    s.restore();
    envStub.restore();
  }
  assertEquals(handlers.length, 1);
});
