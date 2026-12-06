import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }));

describe('GET /api/debug/error', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('fails on purpose on staging', async () => {
    vi.stubEnv('APP_ENV', 'staging');
    await expect(GET()).rejects.toThrow('Sentry test error');
  });

  it('does not exist anywhere else', async () => {
    for (const env of ['production', 'development', '']) {
      vi.stubEnv('APP_ENV', env);
      expect((await GET()).status).toBe(404);
    }
  });

  it('is rendered per request, not at build time', async () => {
    const { connection } = await import('next/server');
    vi.stubEnv('APP_ENV', 'production');
    await GET();
    expect(connection).toHaveBeenCalled();
  });
});
