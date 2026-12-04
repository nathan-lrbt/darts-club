import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { supabaseEnv } from '@/lib/supabase/server';
import { DEVICE_HEADER, signDeviceCall } from './signing';

/**
 * The database functions a staff device may reach, and the argument carrying its
 * credential. Anything else is refused here, and the database refuses unsigned calls.
 */
const ALLOWED = {
  device_pair: 'p_code',
  device_session: 'p_secret',
  device_unlock: 'p_secret',
  device_player_card: 'p_secret',
  device_card_action: 'p_secret',
  device_calendar: 'p_secret',
  device_calendar_action: 'p_secret',
} as const;
export type DeviceFunction = keyof typeof ALLOWED;

/**
 * Calls a device function with the public key, signed for this device (and the acting
 * staff member, passed as p_staff, once the PIN is checked). The tablet never holds a
 * Supabase session.
 */
export async function deviceRpc<T>(
  fn: DeviceFunction,
  credential: string,
  args: Record<string, unknown> = {},
  staff: string | null = null,
): Promise<{ data: T | null; error: { message: string } | null }> {
  if (!Object.hasOwn(ALLOWED, fn)) throw new Error(`not a device function: ${String(fn)}`);
  const { url, key } = supabaseEnv();
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { [DEVICE_HEADER]: signDeviceCall(fn, credential, staff) } },
  });
  // The acting staff member is always the one the call is signed for.
  const params = { ...args, [ALLOWED[fn]]: credential, ...(staff ? { p_staff: staff } : {}) };
  const { data, error } = await client.rpc(fn, params);
  return { data: (data as T | null) ?? null, error: error ? { message: error.message } : null };
}
