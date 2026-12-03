import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

describe('GET /api/health', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('returns only status and version', async () => {
    vi.stubEnv('APP_VERSION', 'abc1234');
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', version: 'abc1234' });
  });

  it('reports "dev" when no version is set', async () => {
    vi.stubEnv('APP_VERSION', undefined as unknown as string);
    expect(await GET().json()).toEqual({ status: 'ok', version: 'dev' });
  });
});
