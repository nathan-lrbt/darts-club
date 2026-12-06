import { assertEquals, assertMatch, assertNotEquals, assertRejects } from '@std/assert';
import { stub } from '@std/testing/mock';
import { createDeps } from './deps.ts';

const env = (values: Record<string, string>) => ({ get: (k: string) => values[k] });
const baseEnv = {
  SUPABASE_URL: 'http://db.example.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  SUPABASE_ANON_KEY: 'anon-key',
  MAILPIT_URL: 'http://mailpit',
  TURNSTILE_DISABLED: 'true',
};

const b64url = (v: unknown) =>
  btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (payload: Record<string, unknown>) =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.c2lnbmF0dXJl`;

/** Routes supabase-js requests to canned responses and records them. */
function fakeFetch(routes: Record<string, [number, unknown]>) {
  const seen: { url: string; headers: Headers; body: string }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push({ url, headers: new Headers(init?.headers), body: String(init?.body ?? '') });
    const path = new URL(url).pathname;
    const [status, body] = routes[path] ?? [404, { message: 'not found' }];
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

Deno.test('getClaims returns the verified claims, or null for invalid tokens', async () => {
  const claims = {
    sub: 'user-1',
    session_id: 's-1',
    aal: 'aal1',
    role: 'authenticated',
    exp: 4102444800,
  };
  const ok = fakeFetch({ '/auth/v1/user': [200, { id: 'user-1', aud: 'authenticated' }] });
  const got = await createDeps(env(baseEnv), ok.fetchImpl).getClaims(jwt(claims));
  assertEquals([got?.sub, got?.session_id], ['user-1', 's-1']);

  const rejected = fakeFetch({ '/auth/v1/user': [401, { message: 'invalid JWT' }] });
  assertEquals(await createDeps(env(baseEnv), rejected.fetchImpl).getClaims(jwt(claims)), null);
  assertEquals(await createDeps(env(baseEnv), rejected.fetchImpl).getClaims('not-a-jwt'), null);
});

Deno.test('rpc calls the database with the service key and surfaces errors', async () => {
  const { seen, fetchImpl } = fakeFetch({
    '/rest/v1/rpc/device_trust_check': [200, true],
    '/rest/v1/rpc/broken': [400, { message: 'boom', code: 'P0001' }],
  });
  const deps = createDeps(env(baseEnv), fetchImpl);
  assertEquals(await deps.rpc('device_trust_check', { p_token: 't' }), true);
  assertEquals(seen[0]!.headers.get('apikey'), 'service-key');
  assertEquals(JSON.parse(seen[0]!.body), { p_token: 't' });
  await assertRejects(() => deps.rpc('broken', {}), Error, 'broken: boom');
});

Deno.test('mail and CAPTCHA follow the environment', async () => {
  const { seen, fetchImpl } = fakeFetch({ '/api/v1/send': [200, {}] });
  const deps = createDeps(env(baseEnv), fetchImpl);
  await deps.sendCodeEmail('p@example.test', '123456', 'fr');
  assertEquals(new URL(seen[0]!.url).host, 'mailpit');
  assertEquals(JSON.parse(seen[0]!.body).From, {
    Email: 'no-reply@example.test',
    Name: '1205 DART CLUB',
  });
  assertEquals(await deps.verifyCaptcha(undefined, null), true);

  const strict = createDeps(
    env({ ...baseEnv, TURNSTILE_DISABLED: '', MAIL_FROM_EMAIL: 'a@b.test', MAIL_FROM_NAME: 'N' }),
    fetchImpl,
  );
  assertEquals(await strict.verifyCaptcha('t', null), false);
  await strict.sendCodeEmail('p@example.test', '1', 'en');
  assertEquals(JSON.parse(seen[1]!.body).From, { Email: 'a@b.test', Name: 'N' });
});

Deno.test('hashIp is a stable keyed hash that does not reveal the address', async () => {
  const deps = createDeps(env(baseEnv));
  const h = await deps.hashIp('1.2.3.4');
  assertMatch(h, /^[0-9a-f]{32}$/);
  assertEquals(await deps.hashIp('1.2.3.4'), h);
  assertNotEquals(await deps.hashIp('1.2.3.5'), h);
  assertNotEquals(
    await createDeps(env({ ...baseEnv, SUPABASE_SERVICE_ROLE_KEY: 'other' })).hashIp('1.2.3.4'),
    h,
  );
});

Deno.test('log writes one JSON line to stderr', () => {
  const lines: unknown[] = [];
  const s = stub(console, 'error', (line: unknown) => void lines.push(line));
  try {
    createDeps(env(baseEnv)).log('failed', { error: 'x' });
  } finally {
    s.restore();
  }
  assertEquals(lines, [JSON.stringify({ level: 'error', message: 'failed', error: 'x' })]);
});

Deno.test('test errors are allowed on staging only', () => {
  assertEquals(createDeps(env({ ...baseEnv, APP_ENV: 'staging' })).testErrors, true);
  assertEquals(createDeps(env({ ...baseEnv, APP_ENV: 'production' })).testErrors, false);
  assertEquals(createDeps(env(baseEnv)).testErrors, false);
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
  assertEquals(typeof handlers[0], 'function');
});
