import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { deviceKey, signDeviceCall } from './signing';

const KEY = 'k'.repeat(64);
const NOW = Date.UTC(2026, 11, 5, 18, 0, 0);
const STAFF = '11111111-1111-1111-1111-111111111111';

afterEach(() => {
  delete process.env.STAFF_DEVICE_HMAC_KEY;
});

/** The message the database rebuilds (app.check_device_signature). */
const expected = (fn: string, credential: string, staff: string) => {
  const hash = createHash('sha256').update(credential).digest('hex');
  return createHmac('sha256', KEY)
    .update(`v1|${fn}|${hash}|${staff}|${NOW / 1000}`)
    .digest('hex');
};

describe('signDeviceCall', () => {
  it('signs the function, the credential, the staff member and the time', () => {
    expect(signDeviceCall('device_session', 'secret', STAFF, NOW, KEY)).toBe(
      `v1.${NOW / 1000}.${expected('device_session', 'secret', STAFF)}`,
    );
  });
  it('leaves the staff field empty before a PIN is checked', () => {
    expect(signDeviceCall('device_pair', 'code', null, NOW + 999, KEY)).toBe(
      `v1.${NOW / 1000}.${expected('device_pair', 'code', '')}`,
    );
  });
  it('changes with any of them', () => {
    const base = signDeviceCall('device_session', 'secret', STAFF, NOW, KEY);
    expect(signDeviceCall('device_pair', 'secret', STAFF, NOW, KEY)).not.toBe(base);
    expect(signDeviceCall('device_session', 'other', STAFF, NOW, KEY)).not.toBe(base);
    expect(signDeviceCall('device_session', 'secret', null, NOW, KEY)).not.toBe(base);
    expect(signDeviceCall('device_session', 'secret', STAFF, NOW, 'x')).not.toBe(base);
  });
  it('uses the server key, which must be set', () => {
    expect(() => deviceKey()).toThrow('STAFF_DEVICE_HMAC_KEY must be set');
    process.env.STAFF_DEVICE_HMAC_KEY = KEY;
    expect(signDeviceCall('device_session', 'secret', STAFF, NOW)).toBe(
      signDeviceCall('device_session', 'secret', STAFF, NOW, KEY),
    );
    expect(signDeviceCall('device_session', 'secret', STAFF)).toMatch(/^v1\.\d+\.[0-9a-f]{64}$/);
  });
});
