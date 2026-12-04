import 'server-only';
import { cookies } from 'next/headers';
import { DEVICE_COOKIE, DEVICE_SECRET } from './cookie';
import { deviceRpc } from './rpc';
import { readUnlock, UNLOCK_COOKIE } from './unlock';

export interface DeviceStaff {
  id: string;
  name: string;
}
export type DeviceSession =
  | {
      status: 'ready';
      device: { id: string; name: string };
      staff: DeviceStaff[];
      /** Who unlocked the tablet, while the 60-second window is open. */
      unlocked: DeviceStaff | null;
    }
  | { status: 'not_enrolled' | 'revoked' | 'suspended' | 'unavailable' };

interface SessionAnswer {
  error?: string;
  device?: { id: string; name: string };
  staff?: DeviceStaff[];
}

const PROBLEMS: Record<string, DeviceSession['status']> = {
  device_unknown: 'not_enrolled',
  device_revoked: 'revoked',
  device_suspended: 'suspended',
};

/** This tablet's secret, from its HttpOnly cookie. */
export async function deviceSecret(): Promise<string | null> {
  const secret = (await cookies()).get(DEVICE_COOKIE)?.value;
  return secret && DEVICE_SECRET.test(secret) ? secret : null;
}

/** The tablet's secret and the staff member who unlocked it, if the window is open. */
export async function unlockedCaller(): Promise<{ secret: string; staff: string } | null> {
  const secret = await deviceSecret();
  if (!secret) return null;
  const staff = readUnlock((await cookies()).get(UNLOCK_COOKIE)?.value, secret);
  return staff ? { secret, staff } : null;
}

/** This tablet, from its cookie: checked by the database on every request. */
export async function loadDeviceSession(): Promise<DeviceSession> {
  const secret = await deviceSecret();
  if (!secret) return { status: 'not_enrolled' };
  const { data, error } = await deviceRpc<SessionAnswer>('device_session', secret);
  if (error || !data) return { status: 'unavailable' };
  if (data.error) return { status: PROBLEMS[data.error] ?? 'unavailable' } as DeviceSession;
  if (!data.device) return { status: 'unavailable' };
  const staff = data.staff ?? [];
  const caller = await unlockedCaller();
  return {
    status: 'ready',
    device: data.device,
    staff,
    unlocked: staff.find((s) => s.id === caller?.staff) ?? null,
  };
}
