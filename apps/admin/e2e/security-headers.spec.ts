import { expect, test } from './fixtures';

// Task 4.12: security headers on key routes. The CSP itself is exercised by every
// browser test (see fixtures.ts), which fails on any violation.
const routes = ['/login', '/settings', '/scan', '/display/checkin', '/api/health'];

for (const route of routes) {
  test(`security headers on ${route}`, async ({ request }) => {
    const res = await request.get(route, { maxRedirects: 0 });
    const headers = res.headers();
    const csp = headers['content-security-policy'] ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' /);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(headers['referrer-policy']).toBe('strict-origin');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['permissions-policy']).toContain(
      route.startsWith('/display') || route.startsWith('/api') ? 'camera=()' : 'camera=(self)',
    );
  });
}

test('a new nonce for every response, used by the page scripts', async ({ page, request }) => {
  const nonceOf = (csp: string | undefined) => /'nonce-([^']+)'/.exec(csp ?? '')?.[1];
  const first = nonceOf((await request.get('/login')).headers()['content-security-policy']);
  const response = await page.goto('/login');
  const second = nonceOf(response?.headers()['content-security-policy']);
  expect(first).toBeTruthy();
  expect(second).not.toBe(first);
  // The browser hides nonce attributes from the DOM; the property keeps the value.
  const nonces = await page.$$eval('script[nonce]', (els) =>
    els.map((el) => (el as HTMLScriptElement).nonce),
  );
  expect(nonces.length).toBeGreaterThan(0);
  expect(new Set(nonces)).toEqual(new Set([second]));
});
