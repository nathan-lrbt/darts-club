/**
 * Back-office access rules (account-security spec; design decisions 13 and 17), kept
 * free of framework code so they are unit-tested directly. These checks decide which
 * page to show; the database enforces the same rules on every call (is_staff,
 * is_admin and aal2 in RLS and RPCs).
 */

/** Personal back-office sessions end after 12 hours without a request. */
export const IDLE_LIMIT_MS = 12 * 60 * 60 * 1000;
export const IDLE_COOKIE = 'bo_last_active';
/** The Auth challenge reused for a whole sign-in (see the MFA migration). */
export const CHALLENGE_COOKIE = 'bo_mfa_challenge';

/** A session is idle when its last request is unknown or older than the limit. */
export function isIdle(lastActive: string | undefined, now: number): boolean {
  const last = Number(lastActive);
  return !Number.isFinite(last) || last <= 0 || now - last > IDLE_LIMIT_MS;
}

export interface StoredChallenge {
  factorId: string;
  challengeId: string;
  expiresAt: number;
}

export const encodeChallenge = (c: StoredChallenge): string =>
  `${c.factorId}.${c.challengeId}.${c.expiresAt}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeChallenge(value: string | undefined): StoredChallenge | null {
  const [factorId, challengeId, expires] = (value ?? '').split('.');
  const expiresAt = Number(expires);
  if (!factorId || !challengeId || !UUID.test(factorId) || !UUID.test(challengeId)) return null;
  if (!Number.isFinite(expiresAt)) return null;
  return { factorId, challengeId, expiresAt };
}

/** A stored challenge for this factor that still has a safety margin before expiry. */
export const reusableChallenge = (
  stored: StoredChallenge | null,
  factorId: string,
  nowSeconds: number,
): StoredChallenge | null =>
  stored && stored.factorId === factorId && stored.expiresAt - 15 > nowSeconds ? stored : null;

export const isSixDigitCode = (code: string): boolean => /^\d{6}$/.test(code);

export interface SessionClaims {
  sub: string;
  email?: string;
  aal?: string;
  app_role?: string;
  app_status?: string;
}

export type Role = 'staff' | 'admin';

export type AccessState =
  | { status: 'signedOut' }
  | { status: 'player' }
  | { status: 'suspended' }
  | { status: 'enroll'; userId: string }
  | { status: 'challenge'; userId: string }
  | { status: 'ready'; userId: string; email: string; role: Role };

/** Which step a session is at, from its verified claims and verified factors. */
export function accessFor(claims: SessionClaims | null, verifiedFactors: number): AccessState {
  if (!claims) return { status: 'signedOut' };
  if (claims.app_status !== 'active') return { status: 'suspended' };
  if (claims.app_role !== 'staff' && claims.app_role !== 'admin') return { status: 'player' };
  if (claims.aal === 'aal2') {
    return {
      status: 'ready',
      userId: claims.sub,
      email: claims.email ?? '',
      role: claims.app_role,
    };
  }
  return verifiedFactors > 0
    ? { status: 'challenge', userId: claims.sub }
    : { status: 'enroll', userId: claims.sub };
}

/** Where each state belongs. */
export function pathFor(state: AccessState): string {
  switch (state.status) {
    case 'signedOut':
      return '/login';
    case 'player':
    case 'suspended':
      return '/no-access';
    case 'enroll':
    case 'challenge':
      return '/mfa';
    default:
      return '/';
  }
}

export interface NavItem {
  href: string;
  key: 'scan' | 'calendar' | 'settings' | 'devices' | 'audit' | 'security';
  adminOnly: boolean;
}

/** Back-office navigation: staff see staff pages; admin pages need the admin role. */
export const NAV: readonly NavItem[] = [
  { href: '/scan', key: 'scan', adminOnly: false },
  { href: '/calendar', key: 'calendar', adminOnly: false },
  { href: '/settings', key: 'settings', adminOnly: true },
  { href: '/devices', key: 'devices', adminOnly: true },
  { href: '/audit', key: 'audit', adminOnly: true },
  { href: '/security', key: 'security', adminOnly: false },
];

export const navFor = (role: Role): NavItem[] =>
  NAV.filter((item) => role === 'admin' || !item.adminOnly);

/** Where to go after re-authenticating: back-office pages only, never another site. */
export const safeNext = (next: string | null | undefined): string =>
  NAV.some((item) => item.href === next) ? (next as string) : '/';
