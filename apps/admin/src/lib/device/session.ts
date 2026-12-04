import 'server-only';
import { cookies } from 'next/headers';
import { DEVICE_COOKIE, DEVICE_SECRET } from './cookie';
import { deviceRpc } from './rpc';

export interface DeviceStaff {
  id: string;
  name: string;
}
export type DeviceSession =
  | { status: 'ready'; device: { id: string; name: string }; staff: DeviceStaff[] }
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

/** This tablet, from its cookie: checked by the database on every request. */
export async function loadDeviceSession(): Promise<DeviceSession> {
  const secret = (await cookies()).get(DEVICE_COOKIE)?.value;
  if (!secret || !DEVICE_SECRET.test(secret)) return { status: 'not_enrolled' };
  const { data, error } = await deviceRpc<SessionAnswer>('device_session', secret);
  if (error || !data) return { status: 'unavailable' };
  if (data.error) return { status: PROBLEMS[data.error] ?? 'unavailable' } as DeviceSession;
  if (!data.device) return { status: 'unavailable' };
  return { status: 'ready', device: data.device, staff: data.staff ?? [] };
}
