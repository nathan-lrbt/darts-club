import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_KEY_STORAGE, deviceKeyStore, fetchCheckinToken } from './checkin-display';

const config = { url: 'https://db.example.test', publishableKey: 'pk' };
const respond = (status: number, body: unknown = {}) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('fetchCheckinToken', () => {
  it('posts the device key to get_checkin_token and parses the code', async () => {
    const fetchImpl = respond(200, { token: 'dcv1.1.sig', expires_at: '2026-12-05T18:01:00Z' });
    await expect(fetchCheckinToken(config, 'key-1', fetchImpl)).resolves.toEqual({
      kind: 'ok',
      token: 'dcv1.1.sig',
      expiresAt: new Date('2026-12-05T18:01:00Z'),
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://db.example.test/rest/v1/rpc/get_checkin_token',
      {
        method: 'POST',
        headers: { apikey: 'pk', 'content-type': 'application/json' },
        body: JSON.stringify({ p_device_key: 'key-1' }),
        cache: 'no-store',
      },
    );
  });

  it.each([401, 403])('reports an unregistered device on %s', async (status) => {
    await expect(fetchCheckinToken(config, 'k', respond(status))).resolves.toEqual({
      kind: 'unauthorized',
    });
  });

  it('throws on other server errors', async () => {
    await expect(fetchCheckinToken(config, 'k', respond(500))).rejects.toThrow('500');
  });
});

describe('deviceKeyStore', () => {
  afterEach(() => window.localStorage.clear());

  it('stores the trimmed key, reads and clears it', () => {
    deviceKeyStore.set('  abc  ');
    expect(window.localStorage.getItem(DEVICE_KEY_STORAGE)).toBe('abc');
    expect(deviceKeyStore.get()).toBe('abc');
    deviceKeyStore.clear();
    expect(deviceKeyStore.get()).toBeNull();
  });
});
