import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clientErrorTrackingOptions,
  environmentFromHostname,
  serverErrorTrackingOptions,
} from './observability';

describe('environmentFromHostname', () => {
  it.each([
    ['localhost', 'development'],
    ['127.0.0.1', 'development'],
    ['admin.localhost', 'development'],
    ['staging.example.ch', 'staging'],
    ['staging-darts.example.ch', 'staging'],
    ['darts.example.ch', 'production'],
    ['notstaging.example.ch', 'production'],
  ])('%s is %s', (host, env) => {
    expect(environmentFromHostname(host)).toBe(env);
  });
});

describe('error tracking options', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('builds browser options from public build values and the host', () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://k@o1.ingest.de.sentry.io/1');
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', 'abc123');
    expect(clientErrorTrackingOptions('staging.example.ch')).toMatchObject({
      enabled: true,
      environment: 'staging',
      release: 'abc123',
      sendDefaultPii: false,
    });
  });

  it('is disabled without a DSN and defaults the release', () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', undefined as unknown as string);
    expect(clientErrorTrackingOptions('localhost')).toMatchObject({
      enabled: false,
      release: 'dev',
    });
  });

  it('builds server options from runtime variables', () => {
    expect(
      serverErrorTrackingOptions({
        SENTRY_DSN: 'https://k@o1.ingest.de.sentry.io/2',
        APP_ENV: 'production',
        APP_VERSION: 'v1',
      }),
    ).toMatchObject({
      enabled: true,
      environment: 'production',
      release: 'v1',
      tracesSampleRate: 0.1,
    });
    expect(serverErrorTrackingOptions({})).toMatchObject({
      enabled: false,
      environment: 'development',
      release: 'dev',
    });
  });
});
