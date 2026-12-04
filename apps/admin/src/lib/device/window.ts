import 'server-only';
import { cookies } from 'next/headers';
import { bo } from '@/lib/text';
import { UNLOCK_COOKIE, unlockCookieOptions, unlockValue } from './unlock';

/** The member who unlocked this tablet, and the tablet's secret. */
export type Caller = { secret: string; staff: string };

/** What staff see when the database refuses a PIN or the tablet. */
export const UNLOCK_ERRORS: Record<string, string> = {
  wrong: bo.device.pinWrong,
  locked: bo.device.pinLocked,
  no_pin: bo.device.pinNone,
  device_suspended: bo.device.suspended,
  device_revoked: bo.device.revoked,
  device_unknown: bo.device.notEnrolled,
};

/** Keeps the unlock window open after each successful step. */
export async function extendUnlock(caller: Caller) {
  (await cookies()).set(
    UNLOCK_COOKIE,
    unlockValue(caller.secret, caller.staff),
    unlockCookieOptions(),
  );
}

/** Closes the unlock window: the next step needs a PIN again. */
export async function clearUnlock() {
  (await cookies()).set(UNLOCK_COOKIE, '', { ...unlockCookieOptions(), maxAge: 0 });
}
