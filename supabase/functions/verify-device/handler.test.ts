import { assertEquals } from '@std/assert';
import { clientIp, createHandler, type Deps } from './handler.ts';

const claims = { sub: 'user-1', session_id: 'session-1', aal: 'aal1' };

function fakeDeps(overrides: Partial<Deps> = {}, rpcResults: Record<string, unknown> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const emails: unknown[][] = [];
  const logs: string[] = [];
  const reported: unknown[] = [];
  const deps: Deps = {
    getClaims: async (jwt) => (jwt === 'good' ? claims : null),
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      return fn in rpcResults ? rpcResults[fn] : fn === 'service_rate_limit' ? true : null;
    },
    verifyCaptcha: async (token) => token === 'captcha-ok',
    sendCodeEmail: async (...args) => void emails.push(args),
    hashIp: async (ip) => `hash(${ip})`,
    log: (message) => void logs.push(message),
    reportError: (error) => void reported.push(error),
    testErrors: false,
    ...overrides,
  };
  return { deps, calls, emails, logs, reported };
}

function post(body: unknown, headers: Record<string, string> = { authorization: 'Bearer good' }) {
  return new Request('http://localhost/verify-device', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function call(deps: Deps, req: Request) {
  const res = await createHandler(deps)(req);
  return { status: res.status, body: await res.json(), cache: res.headers.get('cache-control') };
}

Deno.test('rejects other methods', async () => {
  const { deps } = fakeDeps();
  assertEquals((await call(deps, new Request('http://localhost', { method: 'GET' }))).status, 405);
});

Deno.test('rejects missing or invalid tokens', async () => {
  const { deps, calls } = fakeDeps();
  assertEquals((await call(deps, post({ action: 'trust' }, {}))).status, 401);
  assertEquals(
    (await call(deps, post({ action: 'trust' }, { authorization: 'Bearer bad' }))).status,
    401,
  );
  assertEquals(
    (await call(deps, post({ action: 'trust' }, { authorization: 'Basic x' }))).status,
    401,
  );
  assertEquals(calls.length, 0);
});

Deno.test('rejects tokens without a session', async () => {
  const { deps } = fakeDeps({ getClaims: async () => ({ sub: 'u', session_id: '' }) });
  assertEquals((await call(deps, post({ action: 'trust' }))).status, 401);
});

Deno.test('rejects malformed, oversized and non-object bodies', async () => {
  const { deps } = fakeDeps();
  assertEquals((await call(deps, post('{not json'))).status, 400);
  assertEquals((await call(deps, post('[1]'))).status, 400);
  assertEquals((await call(deps, post('null'))).status, 400);
  assertEquals((await call(deps, post({ action: 'trust', token: 'x'.repeat(3000) }))).status, 400);
  assertEquals((await call(deps, post({ action: 'other' }))).body, { error: 'bad_request' });
});

Deno.test('an authenticator session (aal2) is already verified', async () => {
  const { deps, calls } = fakeDeps({ getClaims: async () => ({ ...claims, aal: 'aal2' }) });
  assertEquals((await call(deps, post({ action: 'request' }))).body, { status: 'verified' });
  assertEquals(calls.length, 0);
});

Deno.test('limits requests per hashed IP, then per user', async () => {
  const ipLimited = fakeDeps({
    rpc: async (_fn, args) => !String(args.p_key).startsWith('verify-device:ip:'),
  });
  const res = await call(
    ipLimited.deps,
    post({ action: 'trust' }, { authorization: 'Bearer good', 'x-forwarded-for': '1.2.3.4' }),
  );
  assertEquals([res.status, res.body], [429, { error: 'rate_limited' }]);

  const { deps, calls } = fakeDeps({}, { service_rate_limit: false });
  assertEquals((await call(deps, post({ action: 'trust' }))).status, 429);
  assertEquals(calls[0]!.args, {
    p_key: 'verify-device:user:user-1',
    p_max: 30,
    p_window_seconds: 600,
  });
});

Deno.test('the IP key holds a hash, never the address', async () => {
  const { deps, calls } = fakeDeps();
  await call(
    deps,
    post({ action: 'trust' }, { authorization: 'Bearer good', 'cf-connecting-ip': '5.6.7.8' }),
  );
  assertEquals(calls[0]!.args.p_key, 'verify-device:ip:hash(5.6.7.8)');
});

Deno.test('trust: a known device verifies the session', async () => {
  const { deps, calls } = fakeDeps({}, { device_trust_check: true });
  const res = await call(deps, post({ action: 'trust', token: 'abc' }));
  assertEquals([res.status, res.body, res.cache], [200, { status: 'verified' }, 'no-store']);
  assertEquals(calls.at(-1), {
    fn: 'device_trust_check',
    args: { p_user: 'user-1', p_session: 'session-1', p_token: 'abc' },
  });
});

Deno.test('trust: an unknown device or missing token is untrusted', async () => {
  const { deps, calls } = fakeDeps({}, { device_trust_check: false });
  assertEquals((await call(deps, post({ action: 'trust', token: 'abc' }))).body, {
    status: 'untrusted',
  });
  assertEquals((await call(deps, post({ action: 'trust' }))).body, { status: 'untrusted' });
  assertEquals(calls.filter((c) => c.fn === 'device_trust_check').length, 1);
});

Deno.test('trust: a session opened with an email code is verified and trusted', async () => {
  const { deps, calls } = fakeDeps(
    { getClaims: async () => ({ ...claims, amr: [{ method: 'otp' }] }) },
    { device_email_proof: { ok: true, trust_token: 'tt' } },
  );
  const res = await call(deps, post({ action: 'trust', label: 'Pixel' }));
  assertEquals([res.status, res.body], [200, { status: 'verified', trustToken: 'tt' }]);
  assertEquals(calls.at(-1), {
    fn: 'device_email_proof',
    args: { p_user: 'user-1', p_session: 'session-1', p_label: 'Pixel' },
  });

  const refused = fakeDeps(
    { getClaims: async () => ({ ...claims, amr: [{ method: 'recovery' }] }) },
    { device_email_proof: { ok: false, error: 'invalid_session' } },
  );
  assertEquals((await call(refused.deps, post({ action: 'trust' }))).status, 401);
  const odd = fakeDeps(
    { getClaims: async () => ({ ...claims, amr: [{ method: 'otp' }] }) },
    { device_email_proof: { ok: false, error: 'other' } },
  );
  assertEquals((await call(odd.deps, post({ action: 'trust' }))).status, 400);
});

Deno.test('trust: a password sign-in is not an email proof', async () => {
  const { deps, calls } = fakeDeps({
    getClaims: async () => ({ ...claims, amr: [{ method: 'password' }] }),
  });
  assertEquals((await call(deps, post({ action: 'trust' }))).body, { status: 'untrusted' });
  assertEquals(
    calls.some((c) => c.fn === 'device_email_proof'),
    false,
  );
});

Deno.test('request: refused without a valid CAPTCHA', async () => {
  const { deps, calls } = fakeDeps();
  const res = await call(deps, post({ action: 'request', captchaToken: 'nope' }));
  assertEquals([res.status, res.body], [403, { error: 'captcha_failed' }]);
  assertEquals(
    calls.some((c) => c.fn === 'device_code_issue'),
    false,
  );
});

Deno.test('request: emails the code in the player language and never returns it', async () => {
  const { deps, emails } = fakeDeps(
    {},
    {
      device_code_issue: {
        ok: true,
        status: 'code_sent',
        code: '123456',
        email: 'pia@example.test',
        language: 'en',
      },
    },
  );
  const res = await call(deps, post({ action: 'request', captchaToken: 'captcha-ok' }));
  assertEquals([res.status, res.body], [200, { status: 'code_sent' }]);
  assertEquals(emails, [['pia@example.test', '123456', 'en']]);
});

Deno.test('request: defaults the email to French', async () => {
  const { deps, emails } = fakeDeps(
    {},
    {
      device_code_issue: { ok: true, status: 'code_sent', code: '1', email: 'e', language: null },
    },
  );
  await call(deps, post({ action: 'request', captchaToken: 'captcha-ok' }));
  assertEquals(emails[0]![2], 'fr');
});

Deno.test('request: an already verified session gets no email', async () => {
  const { deps, emails } = fakeDeps({}, { device_code_issue: { ok: true, status: 'verified' } });
  assertEquals((await call(deps, post({ action: 'request', captchaToken: 'captcha-ok' }))).body, {
    status: 'verified',
  });
  assertEquals(emails.length, 0);
});

Deno.test('request: maps server refusals to statuses', async () => {
  for (const [error, status] of [
    ['rate_limited', 429],
    ['invalid_session', 401],
    ['other', 400],
  ] as const) {
    const { deps } = fakeDeps({}, { device_code_issue: { ok: false, error } });
    const res = await call(deps, post({ action: 'request', captchaToken: 'captcha-ok' }));
    assertEquals([res.status, res.body], [status, { error }]);
  }
});

Deno.test('verify: the right code returns a trust token', async () => {
  const { deps, calls } = fakeDeps({}, { device_code_verify: { ok: true, trust_token: 'tt' } });
  const res = await call(deps, post({ action: 'verify', code: '123456', label: 'Pixel' }));
  assertEquals([res.status, res.body], [200, { status: 'verified', trustToken: 'tt' }]);
  assertEquals(calls.at(-1)!.args, {
    p_user: 'user-1',
    p_session: 'session-1',
    p_code: '123456',
    p_label: 'Pixel',
  });
});

Deno.test('verify: wrong codes report attempts left; lockout is 429', async () => {
  const wrong = fakeDeps(
    {},
    { device_code_verify: { ok: false, error: 'invalid', attempts_left: 2 } },
  );
  const res = await call(wrong.deps, post({ action: 'verify', code: 42 }));
  assertEquals([res.status, res.body], [400, { error: 'invalid', attemptsLeft: 2 }]);
  assertEquals(wrong.calls.at(-1)!.args.p_code, '');
  assertEquals(wrong.calls.at(-1)!.args.p_label, null);

  const locked = fakeDeps({}, { device_code_verify: { ok: false, error: 'too_many_attempts' } });
  const res2 = await call(locked.deps, post({ action: 'verify', code: '000000' }));
  assertEquals([res2.status, res2.body], [429, { error: 'too_many_attempts' }]);
});

Deno.test('unexpected failures return a generic error and are logged', async () => {
  const failure = new Error('db down');
  const { deps, logs, reported } = fakeDeps({
    rpc: () => Promise.reject(failure),
  });
  const res = await call(deps, post({ action: 'trust', token: 'x' }));
  assertEquals([res.status, res.body], [500, { error: 'server_error' }]);
  assertEquals(logs, ['verify-device failed']);
  assertEquals(reported, [failure]);

  const other = fakeDeps({ rpc: () => Promise.reject('plain') });
  assertEquals((await call(other.deps, post({ action: 'trust' }))).status, 500);
});

Deno.test('clientIp prefers the Cloudflare header, then the first forwarded address', () => {
  const req = (h: Record<string, string>) => new Request('http://x', { headers: h });
  assertEquals(
    clientIp(req({ 'cf-connecting-ip': ' 9.9.9.9 ', 'x-forwarded-for': '1.1.1.1' })),
    '9.9.9.9',
  );
  assertEquals(clientIp(req({ 'x-forwarded-for': '1.1.1.1, 10.0.0.1' })), '1.1.1.1');
  assertEquals(clientIp(req({ 'x-forwarded-for': ' ' })), null);
  assertEquals(clientIp(req({})), null);
});

Deno.test('reauth: sends a code even for a verified session', async () => {
  const { deps, calls, emails } = fakeDeps(
    {},
    {
      device_code_issue: {
        ok: true,
        status: 'code_sent',
        code: '123456',
        email: 'p@x.test',
        language: 'en',
      },
    },
  );
  const res = await call(deps, post({ action: 'reauth', captchaToken: 'captcha-ok' }));
  assertEquals(res.body, { status: 'code_sent' });
  assertEquals(calls.find((c) => c.fn === 'device_code_issue')?.args.p_reauth, true);
  assertEquals(emails.length, 1);
  const plain = fakeDeps({}, { device_code_issue: { ok: true, status: 'verified' } });
  await call(plain.deps, post({ action: 'request', captchaToken: 'captcha-ok' }));
  assertEquals(plain.calls.find((c) => c.fn === 'device_code_issue')?.args.p_reauth, false);
});

Deno.test('reauth: refused without CAPTCHA, and authenticator users use their app', async () => {
  const { deps } = fakeDeps();
  assertEquals((await call(deps, post({ action: 'reauth' }))).status, 403);
  const totp = fakeDeps({ getClaims: async () => ({ ...claims, aal: 'aal2' }) });
  const res = await call(totp.deps, post({ action: 'reauth', captchaToken: 'captcha-ok' }));
  assertEquals([res.status, res.body], [409, { error: 'use_authenticator' }]);
});

Deno.test('test_error fails on purpose on staging only, after the session check', async () => {
  const staging = fakeDeps({ testErrors: true });
  const res = await call(staging.deps, post({ action: 'test_error' }));
  assertEquals([res.status, res.body], [500, { error: 'server_error' }]);
  assertEquals((staging.reported[0] as Error).message.startsWith('Sentry test error'), true);

  const anonymous = fakeDeps({ testErrors: true });
  const denied = await call(anonymous.deps, post({ action: 'test_error' }, {}));
  assertEquals(denied.status, 401);
  assertEquals(anonymous.reported, []);

  const production = fakeDeps();
  const refused = await call(production.deps, post({ action: 'test_error' }));
  assertEquals([refused.status, refused.body], [400, { error: 'bad_request' }]);
  assertEquals(production.reported, []);
});
