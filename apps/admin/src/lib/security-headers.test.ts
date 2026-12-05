// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captchaSiteKey,
  contentSecurityPolicy,
  createNonce,
  headerSettings,
  permissionsPolicy,
  REACT_SHELL_TIME_SCRIPT_HASH,
  securityHeaders,
  sentryReportUri,
  TURNSTILE_ORIGIN,
} from './security-headers';

const DSN = 'https://abc123@o42.ingest.de.sentry.io/4507';
const base = { dev: false, https: true };

afterEach(() => vi.unstubAllEnvs());

describe('createNonce', () => {
  it('is 128 random bits in base64, new every time', () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });
});

describe('contentSecurityPolicy', () => {
  it('allows scripts from our origin, with the nonce, and React’s shell script only', () => {
    const csp = contentSecurityPolicy('N', base);
    expect(csp).toContain(`script-src 'self' 'nonce-N' ${REACT_SHELL_TIME_SCRIPT_HASH};`);
    expect(csp).toContain("style-src 'self' 'nonce-N'");
    expect(csp).not.toMatch(/unsafe-(inline|eval)/);
    for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'"]) {
      expect(csp).toContain(d);
    }
    expect(csp).toContain('upgrade-insecure-requests');
  });
  it('relaxes eval and inline styles in development only, and no upgrade over HTTP', () => {
    const csp = contentSecurityPolicy('N', { dev: true, https: false });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
  it('lets the browser reach Supabase and Sentry, and reports violations to Sentry', () => {
    const csp = contentSecurityPolicy('N', {
      ...base,
      supabaseUrl: 'https://db.example.test/',
      sentryDsn: DSN,
    });
    expect(csp).toContain(
      "connect-src 'self' https://db.example.test wss://db.example.test https://o42.ingest.de.sentry.io;",
    );
    expect(csp).toContain(
      'report-uri https://o42.ingest.de.sentry.io/api/4507/security/?sentry_key=abc123',
    );
  });
  it('allows the local Supabase WebSocket over ws', () => {
    const csp = contentSecurityPolicy('N', { ...base, supabaseUrl: 'http://127.0.0.1:54321' });
    expect(csp).toContain("connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321;");
  });
  it('ignores addresses that are not http(s)', () => {
    const csp = contentSecurityPolicy('N', {
      ...base,
      supabaseUrl: 'javascript:x',
      sentryDsn: '::',
    });
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain('report-uri');
  });
});

describe('contentSecurityPolicy with Turnstile', () => {
  it('allows the widget script and frame only when the CAPTCHA is on', () => {
    const off = contentSecurityPolicy('N', base);
    expect(off).not.toContain(TURNSTILE_ORIGIN);
    expect(off).not.toContain('frame-src');
    const on = contentSecurityPolicy('N', { ...base, captcha: true });
    expect(on).toContain(
      `script-src 'self' 'nonce-N' ${REACT_SHELL_TIME_SCRIPT_HASH} ${TURNSTILE_ORIGIN};`,
    );
    expect(on).toContain(`frame-src ${TURNSTILE_ORIGIN};`);
    expect(on).toContain("frame-ancestors 'none'");
  });
});

describe('sentryReportUri', () => {
  it('needs an https DSN with a key and a numeric project', () => {
    expect(sentryReportUri(undefined)).toBeNull();
    expect(sentryReportUri('not a url')).toBeNull();
    expect(sentryReportUri('http://k@host/1')).toBeNull();
    expect(sentryReportUri('https://host/1')).toBeNull();
    expect(sentryReportUri('https://k@host/abc')).toBeNull();
    expect(sentryReportUri('https://k@host/12')).toBe('https://host/api/12/security/?sentry_key=k');
  });
});

describe('permissionsPolicy', () => {
  it('allows the camera for our own origin on back-office pages, never on the display or API', () => {
    expect(permissionsPolicy('/scan')).toMatch(/^camera=\(self\)/);
    expect(permissionsPolicy('/login')).toMatch(/^camera=\(self\)/);
    expect(permissionsPolicy('/display/checkin')).toMatch(/^camera=\(\)/);
    expect(permissionsPolicy('/api/health')).toMatch(/^camera=\(\)/);
    expect(permissionsPolicy('/displayed')).toMatch(/^camera=\(self\)/);
    expect(permissionsPolicy('/login')).toContain('microphone=(), geolocation=()');
  });
});

describe('securityHeaders', () => {
  it('sets every header', () => {
    expect(securityHeaders('/login', 'N', base)).toMatchObject({
      'Referrer-Policy': 'strict-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    });
  });
});

describe('headerSettings', () => {
  it('reads the environment and the protocol the visitor used', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', DSN);
    const plain = headerSettings(new Request('http://localhost/login'));
    expect(plain).toEqual({
      dev: true,
      https: false,
      supabaseUrl: 'http://127.0.0.1:54321',
      sentryDsn: DSN,
      captcha: false,
    });
    vi.stubEnv('TURNSTILE_SITE_KEY', '0x4AAA');
    expect(headerSettings(new Request('http://localhost/login')).captcha).toBe(true);
    expect(captchaSiteKey()).toBe('0x4AAA');
    vi.stubEnv('TURNSTILE_SITE_KEY', '');
    expect(captchaSiteKey()).toBeUndefined();
    const proxied = new Request('http://admin:3000/login', {
      headers: { 'x-forwarded-proto': 'https, http' },
    });
    expect(headerSettings(proxied).https).toBe(true);
    expect(headerSettings(new Request('https://x.test/')).https).toBe(true);
  });
});
