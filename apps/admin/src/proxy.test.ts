// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHALLENGE_COOKIE, IDLE_COOKIE, IDLE_LIMIT_MS } from '@/lib/auth/rules';

type Adapter = {
  getAll: () => unknown;
  setAll: (l: { name: string; value: string; options?: object }[]) => void;
};
const state = vi.hoisted(() => ({
  claims: null as unknown,
  adapter: null as unknown as Adapter,
  refresh: [] as { name: string; value: string }[],
  signOut: vi.fn(),
}));
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_u: string, _k: string, o: { cookies: Adapter }) => {
    state.adapter = o.cookies;
    return {
      auth: {
        getClaims: async () => {
          if (state.refresh.length) o.cookies.setAll(state.refresh);
          return { data: state.claims && { claims: state.claims } };
        },
        signOut: state.signOut,
      },
    };
  },
}));

const { proxy, config } = await import('./proxy');

const request = (path: string, cookies: Record<string, string> = {}) => {
  const req = new NextRequest(`http://localhost${path}`);
  for (const [k, v] of Object.entries(cookies)) req.cookies.set(k, v);
  return req;
};

beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
  vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'pk');
  state.claims = null;
  state.refresh = [];
  state.signOut.mockClear();
  state.adapter = null as unknown as Adapter;
});
afterEach(() => vi.unstubAllEnvs());

describe('proxy', () => {
  it('does nothing without Supabase settings', async () => {
    vi.stubEnv('SUPABASE_URL', '');
    const res = await proxy(request('/'));
    expect(res.headers.get('location')).toBeNull();
  });
  it('sends signed-out visitors to the sign-in page, and lets them see it', async () => {
    expect(new URL((await proxy(request('/settings'))).headers.get('location')!).pathname).toBe(
      '/login',
    );
    expect((await proxy(request('/login'))).headers.get('location')).toBeNull();
  });
  it('keeps refreshed session cookies, also on a redirect', async () => {
    state.refresh = [{ name: 'sb-auth', value: 'fresh' }];
    const res = await proxy(request('/'));
    expect(res.headers.get('location')).toContain('/login');
    expect(res.cookies.get('sb-auth')?.value).toBe('fresh');
    expect(state.adapter.getAll()).toEqual(
      expect.arrayContaining([{ name: 'sb-auth', value: 'fresh' }]),
    );
  });
  it('signs out a session idle for 12 hours', async () => {
    state.claims = { sub: 'u1' };
    const old = String(Date.now() - IDLE_LIMIT_MS - 1000);
    const res = await proxy(request('/', { [IDLE_COOKIE]: old, [CHALLENGE_COOKIE]: 'x' }));
    expect(state.signOut).toHaveBeenCalledWith({ scope: 'local' });
    const target = new URL(res.headers.get('location')!);
    expect(target.pathname + target.search).toBe('/login?reason=idle');
    const onLogin = await proxy(request('/login', { [IDLE_COOKIE]: old }));
    expect(onLogin.headers.get('location')).toBeNull();
  });
  it('renews the idle window of an active session', async () => {
    state.claims = { sub: 'u1' };
    const res = await proxy(request('/mfa', { [IDLE_COOKIE]: String(Date.now() - 1000) }));
    expect(res.headers.get('location')).toBeNull();
    expect(Number(res.cookies.get(IDLE_COOKIE)?.value)).toBeGreaterThan(Date.now() - 1000);
  });
  it('adds the security headers to every response, redirects included', async () => {
    const redirect = await proxy(request('/settings'));
    expect(redirect.headers.get('location')).toContain('/login');
    expect(redirect.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(redirect.headers.get('x-frame-options')).toBe('DENY');
    state.claims = { sub: 'u1' };
    const page = await proxy(request('/scan', { [IDLE_COOKIE]: String(Date.now()) }));
    expect(page.headers.get('location')).toBeNull();
    expect(page.headers.get('permissions-policy')).toMatch(/^camera=\(self\)/);
    // Next.js reads the nonce from the forwarded request header.
    const forwarded = page.headers.get('x-middleware-request-content-security-policy');
    expect(forwarded).toBe(page.headers.get('content-security-policy'));
  });
  it('sends signed-out visitors of the staging test-error route to the sign-in page', async () => {
    const res = await proxy(request('/api/debug/error'));
    expect(res.headers.get('location')).toContain('/login');
  });
  it('leaves sessions alone on the bar display, staff tablets, the health check and the email page', async () => {
    for (const path of [
      '/display/checkin',
      '/device',
      '/device/pair',
      '/api/health',
      '/email-confirmed',
    ]) {
      const res = await proxy(request(path));
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('content-security-policy')).toContain("'nonce-");
    }
    expect(state.adapter).toBeNull();
  });
  it('runs on every page but static files', () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test('/display/checkin')).toBe(true);
    expect(re.test('/api/health')).toBe(true);
    expect(re.test('/settings')).toBe(true);
    expect(re.test('/_next/static/chunks/a.js')).toBe(false);
  });
});
