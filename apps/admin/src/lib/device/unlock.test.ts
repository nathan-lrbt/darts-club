import { describe, expect, it } from 'vitest';
import { readUnlock, UNLOCK_MS, unlockCookieOptions, unlockValue } from './unlock';

const KEY = 'k'.repeat(64);
const SECRET = 'cd'.repeat(32);
const STAFF = '11111111-1111-1111-1111-111111111111';
const NOW = 1_800_000_000_000;

describe('unlock window', () => {
  const value = unlockValue(SECRET, STAFF, NOW, KEY);

  it('names the staff member for 60 seconds', () => {
    expect(value).toMatch(/^u1\.[0-9a-f-]{36}\.\d+\.[0-9a-f]{64}$/);
    expect(readUnlock(value, SECRET, NOW, KEY)).toBe(STAFF);
    expect(readUnlock(value, SECRET, NOW + UNLOCK_MS - 1, KEY)).toBe(STAFF);
    expect(readUnlock(value, SECRET, NOW + UNLOCK_MS, KEY)).toBeNull();
  });
  it('is bound to this tablet and the server key', () => {
    expect(readUnlock(value, 'ef'.repeat(32), NOW, KEY)).toBeNull();
    expect(readUnlock(value, SECRET, NOW, 'other')).toBeNull();
  });
  it('cannot be edited', () => {
    const [, , expires, mac] = value.split('.');
    const other = '22222222-2222-2222-2222-222222222222';
    expect(readUnlock(`u1.${other}.${expires}.${mac}`, SECRET, NOW, KEY)).toBeNull();
    expect(readUnlock(`u1.${STAFF}.${Number(expires) + 1000}.${mac}`, SECRET, NOW, KEY)).toBeNull();
    expect(readUnlock(`u1.${STAFF}.${expires}.${mac!.slice(2)}`, SECRET, NOW, KEY)).toBeNull();
  });
  it('refuses malformed values and windows longer than 60 seconds', () => {
    for (const bad of [undefined, '', 'u1.x', `u2.${STAFF}.1.ab`, `u1.nope.${NOW + 1000}.ab`]) {
      expect(readUnlock(bad, SECRET, NOW, KEY)).toBeNull();
    }
    const tooLong = unlockValue(SECRET, STAFF, NOW + 10 * UNLOCK_MS, KEY);
    expect(readUnlock(tooLong, SECRET, NOW, KEY)).toBeNull();
  });
  it('lives in a 60-second HttpOnly cookie for /device only', () => {
    expect(unlockCookieOptions()).toEqual({
      httpOnly: true,
      sameSite: 'strict',
      path: '/device',
      secure: false,
      maxAge: 60,
    });
  });
});
