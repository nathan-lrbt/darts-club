import { describe, expect, it } from 'vitest';
import { REDACTED } from '../logging/redact';
import { baseErrorTrackingOptions, parseEnvironment, scrubBreadcrumb, scrubEvent } from './index';

describe('scrubEvent', () => {
  const event = {
    event_id: 'abc',
    message: 'sign-up failed for jane@example.ch',
    user: { id: 'u-1', email: 'jane@example.ch', ip_address: '203.0.113.7', username: 'Jane' },
    request: {
      method: 'POST',
      url: 'https://x.test/verify?code=123456',
      data: { birthdate: '2008-01-01' },
      cookies: { sb: 'session' },
      headers: { authorization: 'Bearer abc' },
      query_string: 'code=123456',
    },
    exception: {
      values: [{ type: 'Error', value: 'duplicate email jane@example.ch' }, { type: 'Other' }],
    },
    breadcrumbs: [
      { message: 'GET /reset?token=t', data: { email: 'jane@example.ch', status: 200 } },
      { category: 'nav' },
    ],
    extra: { birthdate: '2008-01-01', lane: 'E3' },
    contexts: { device: { model: 'Pixel' }, profile: { phone: '+41790000000' } },
    tags: { token: 'secret', screen: 'booking' },
  };

  it('keeps only the user ID', () => {
    expect(scrubEvent(event).user).toEqual({ id: 'u-1' });
  });

  it('drops request body, cookies, headers and query string, and redacts the URL', () => {
    expect(scrubEvent(event).request).toEqual({
      method: 'POST',
      url: `https://x.test/verify?code=${REDACTED}`,
    });
  });

  it('redacts messages, exception values, breadcrumbs, extra, contexts and tags', () => {
    const out = scrubEvent(event);
    const text = JSON.stringify(out);
    expect(text).not.toContain('jane@example.ch');
    expect(text).not.toContain('2008-01-01');
    expect(text).not.toContain('+41790000000');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('203.0.113.7');
    expect(out.extra).toEqual({ birthdate: REDACTED, lane: 'E3' });
    expect(out.exception?.values?.[1]).toEqual({ type: 'Other' });
    expect(out.breadcrumbs?.[1]).toEqual({ category: 'nav' });
    expect(out.event_id).toBe('abc');
  });

  it('does not mutate the input', () => {
    const copy = structuredClone(event);
    scrubEvent(event);
    expect(event).toEqual(copy);
  });

  it('removes users without an ID and handles minimal events', () => {
    expect(scrubEvent({ user: { email: 'a@b.ch' } })).toEqual({});
    expect(scrubEvent({ user: { id: 7 } }).user).toEqual({ id: '7' });
    expect(scrubEvent({ request: null })).toEqual({});
    expect(scrubEvent({ request: {} })).toEqual({ request: {} });
    expect(scrubEvent({ exception: {} })).toEqual({ exception: {} });
  });
});

describe('scrubBreadcrumb', () => {
  it('redacts message and data', () => {
    expect(scrubBreadcrumb({ message: 'mail a@b.ch', data: { pin: '1234' } })).toEqual({
      message: `mail ${REDACTED}`,
      data: { pin: REDACTED },
    });
  });
});

describe('baseErrorTrackingOptions', () => {
  it('disables PII, enables only with a DSN and samples 10% outside development', () => {
    const opts = baseErrorTrackingOptions({
      dsn: 'https://k@o1.ingest.de.sentry.io/1',
      environment: 'staging',
      release: 'r1',
    });
    expect(opts).toMatchObject({
      enabled: true,
      sendDefaultPii: false,
      tracesSampleRate: 0.1,
      environment: 'staging',
      release: 'r1',
    });
    expect(opts.beforeSend({ user: { id: 'u', email: 'a@b.ch' } })).toEqual({ user: { id: 'u' } });
    expect(opts.beforeBreadcrumb({ message: 'a@b.ch' })).toEqual({ message: REDACTED });
    const dev = baseErrorTrackingOptions({
      dsn: undefined,
      environment: 'development',
      release: 'dev',
    });
    expect(dev).toMatchObject({ enabled: false, tracesSampleRate: 1 });
  });
});

describe('parseEnvironment', () => {
  it('accepts staging and production, defaults to development', () => {
    expect(parseEnvironment('staging')).toBe('staging');
    expect(parseEnvironment('production')).toBe('production');
    expect(parseEnvironment(undefined)).toBe('development');
    expect(parseEnvironment('prod')).toBe('development');
  });
});
