import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEVICE_KEY_STORAGE,
  deviceKeyStore,
  fetchCheckinToken,
  pairingLink,
  takeKeyFromLink,
} from './checkin-display';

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

describe('pairing link', () => {
  const KEY = 'ab'.repeat(32);
  afterEach(() => window.localStorage.clear());
  const where = (hash: string) =>
    ({ hash, pathname: '/display/checkin', search: '?x=1' }) as unknown as Location;

  it('puts the key after #, never in the path or query', () => {
    expect(pairingLink('https://bo.example.test', KEY)).toBe(
      `https://bo.example.test/display/checkin#key=${KEY}`,
    );
  });

  it('saves a key from the link and removes it from the address bar', () => {
    const history = { replaceState: vi.fn() } as unknown as History;
    expect(takeKeyFromLink(where(`#key=${KEY}`), history)).toBe(true);
    expect(deviceKeyStore.get()).toBe(KEY);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/display/checkin?x=1');
  });

  it('ignores anything that is not a 64-character key', () => {
    const history = { replaceState: vi.fn() } as unknown as History;
    for (const hash of ['', '#key=abc', `#key=${KEY}&x`, `#other=${KEY}`]) {
      expect(takeKeyFromLink(where(hash), history)).toBe(false);
    }
    expect(deviceKeyStore.get()).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it('reads the real address by default', () => {
    window.history.replaceState(null, '', `/display/checkin#key=${KEY}`);
    expect(takeKeyFromLink()).toBe(true);
    expect(window.location.hash).toBe('');
  });
});
