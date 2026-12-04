import { describe, expect, it } from 'vitest';
import {
  accessFor,
  decodeChallenge,
  encodeChallenge,
  IDLE_LIMIT_MS,
  isIdle,
  isSixDigitCode,
  navFor,
  safeNext,
  pathFor,
  reusableChallenge,
  type SessionClaims,
} from './rules';

const F = '11111111-1111-1111-1111-111111111111';
const C = '22222222-2222-2222-2222-222222222222';

describe('isIdle', () => {
  const now = 1_800_000_000_000;
  it('is idle without a last request, or after 12 hours', () => {
    expect(isIdle(undefined, now)).toBe(true);
    expect(isIdle('garbage', now)).toBe(true);
    expect(isIdle('0', now)).toBe(true);
    expect(isIdle(String(now - IDLE_LIMIT_MS - 1), now)).toBe(true);
  });
  it('is active within 12 hours', () => {
    expect(isIdle(String(now - IDLE_LIMIT_MS + 1000), now)).toBe(false);
    expect(isIdle(String(now), now)).toBe(false);
  });
});

describe('challenge cookie', () => {
  it('round-trips a challenge', () => {
    const c = { factorId: F, challengeId: C, expiresAt: 1700000300 };
    expect(decodeChallenge(encodeChallenge(c))).toEqual(c);
  });
  it.each([undefined, '', 'a.b.c', `${F}.${C}`, `${F}.${C}.soon`, `x.${C}.1`])(
    'rejects %j',
    (v) => {
      expect(decodeChallenge(v)).toBeNull();
    },
  );
  it('reuses a challenge for the same factor until 15 s before expiry', () => {
    const c = { factorId: F, challengeId: C, expiresAt: 1000 };
    expect(reusableChallenge(c, F, 900)).toBe(c);
    expect(reusableChallenge(c, F, 990)).toBeNull();
    expect(reusableChallenge(c, C, 900)).toBeNull();
    expect(reusableChallenge(null, F, 900)).toBeNull();
  });
});

describe('isSixDigitCode', () => {
  it('accepts six digits only', () => {
    expect(isSixDigitCode('123456')).toBe(true);
    expect(isSixDigitCode('12345')).toBe(false);
    expect(isSixDigitCode('12345a')).toBe(false);
  });
});

describe('accessFor and pathFor', () => {
  const staff: SessionClaims = {
    sub: 'u1',
    email: 's@x.test',
    app_role: 'staff',
    app_status: 'active',
    aal: 'aal1',
  };
  it.each([
    [null, 0, 'signedOut', '/login'],
    [{ ...staff, app_status: 'suspended' }, 1, 'suspended', '/no-access'],
    [{ ...staff, app_role: 'player' }, 0, 'player', '/no-access'],
    [{ ...staff, app_role: undefined }, 0, 'player', '/no-access'],
    [staff, 0, 'enroll', '/mfa'],
    [staff, 1, 'challenge', '/mfa'],
    [{ ...staff, aal: 'aal2' }, 1, 'ready', '/'],
  ] as const)('%j with %i factors → %s', (claims, factors, status, path) => {
    const state = accessFor(claims, factors);
    expect(state.status).toBe(status);
    expect(pathFor(state)).toBe(path);
  });
  it('carries the user for a ready session', () => {
    expect(accessFor({ ...staff, aal: 'aal2', app_role: 'admin' }, 1)).toEqual({
      status: 'ready',
      userId: 'u1',
      email: 's@x.test',
      role: 'admin',
    });
    expect(
      accessFor({ sub: 'u2', aal: 'aal2', app_role: 'staff', app_status: 'active' }, 1),
    ).toMatchObject({ email: '' });
  });
});

describe('navFor', () => {
  it('hides admin pages from staff', () => {
    expect(navFor('staff').map((i) => i.href)).toEqual(['/scan', '/calendar', '/security']);
    expect(navFor('admin').map((i) => i.href)).toContain('/settings');
  });
});

describe('safeNext', () => {
  it('allows back-office pages only', () => {
    expect(safeNext('/security')).toBe('/security');
    expect(safeNext('/settings')).toBe('/settings');
    for (const bad of [undefined, null, '', '//evil.test', 'https://evil.test', '/login']) {
      expect(safeNext(bad)).toBe('/');
    }
  });
});
