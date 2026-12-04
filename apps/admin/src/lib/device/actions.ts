'use server';

import { cookies } from 'next/headers';
import { bo } from '@/lib/text';
import { DEVICE_COOKIE, DEVICE_SECRET, deviceCookieOptions } from './cookie';
import { deviceRpc } from './rpc';

export type PairState = { error: string } | { paired: true };

/**
 * Exchanges the single-use pairing code from the admin's link for this tablet's secret,
 * stored in an HttpOnly cookie that only /device pages receive. The secret is never shown.
 */
export async function pairDevice(code: string): Promise<PairState> {
  const d = bo.device;
  if (!DEVICE_SECRET.test(code)) return { error: d.pairingFailed };
  const { data, error } = await deviceRpc<{ secret?: string; error?: string }>('device_pair', code);
  if (error) return { error: d.unavailable };
  if (!data?.secret || !DEVICE_SECRET.test(data.secret)) return { error: d.pairingFailed };
  (await cookies()).set(DEVICE_COOKIE, data.secret, deviceCookieOptions());
  return { paired: true };
}
