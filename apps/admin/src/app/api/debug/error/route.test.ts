import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

describe('GET /api/debug/error', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('fails on purpose on staging', () => {
    vi.stubEnv('APP_ENV', 'staging');
    expect(() => GET()).toThrow('Sentry test error');
  });

  it('does not exist anywhere else', () => {
    for (const env of ['production', 'development', '']) {
      vi.stubEnv('APP_ENV', env);
      expect(GET().status).toBe(404);
    }
  });
});
