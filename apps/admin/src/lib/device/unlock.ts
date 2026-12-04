import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { deviceKey } from './signing';

/**
 * The unlock window: after a staff member's PIN is accepted on a tablet, the server
 * keeps who unlocked it, for 60 seconds from the last action, in a signed cookie bound
 * to this tablet's secret.
 */
export const UNLOCK_COOKIE = 'dc_unlock';
export const UNLOCK_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const mac = (secret: string, staff: string, expires: number, key: string) =>
  createHmac('sha256', key)
    .update(
      `unlock|${createHash('sha256').update(secret).digest('hex')}|${staff}|${String(expires)}`,
    )
    .digest('hex');

/** u1.<staff id>.<expiry in ms>.<hex HMAC>. */
export function unlockValue(
  secret: string,
  staff: string,
  now: number = Date.now(),
  key: string = deviceKey(),
): string {
  const expires = now + UNLOCK_MS;
  return `u1.${staff}.${String(expires)}.${mac(secret, staff, expires, key)}`;
}

/** The staff member who unlocked this tablet, if the window is still open. */
export function readUnlock(
  value: string | undefined,
  secret: string,
  now: number = Date.now(),
  key: string = deviceKey(),
): string | null {
  const parts = value?.split('.') ?? [];
  if (parts.length !== 4 || parts[0] !== 'u1') return null;
  const [, staff, expiresText, given] = parts as [string, string, string, string];
  const expires = Number(expiresText);
  if (!UUID.test(staff) || !/^\d{1,15}$/.test(expiresText) || expires <= now) return null;
  if (expires > now + UNLOCK_MS) return null;
  const expected = Buffer.from(mac(secret, staff, expires, key), 'hex');
  const actual = Buffer.from(given, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? staff : null;
}

export const unlockCookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/device',
  secure: process.env.NODE_ENV === 'production',
  maxAge: UNLOCK_MS / 1000,
});
