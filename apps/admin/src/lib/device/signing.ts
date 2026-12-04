import 'server-only';
import { createHash, createHmac } from 'node:crypto';

/** The header the database checks on every staff-device call (app.check_device_signature). */
export const DEVICE_HEADER = 'x-dartclub-device';

/** The HMAC key shared with the database (Vault secret staff_device_hmac_key). */
export function deviceKey(): string {
  const key = process.env.STAFF_DEVICE_HMAC_KEY;
  if (!key) throw new Error('STAFF_DEVICE_HMAC_KEY must be set');
  return key;
}

/**
 * Signs one call: v1.<unix time>.<hex HMAC-SHA256 of
 * "v1|<function>|<sha256 of the device credential>|<acting staff id or empty>|<unix time>">.
 * The database accepts it for 60 seconds, for that function, device and staff member only.
 */
export function signDeviceCall(
  fn: string,
  credential: string,
  staff: string | null,
  now: number = Date.now(),
  key: string = deviceKey(),
): string {
  const time = Math.floor(now / 1000).toString();
  const message = [
    'v1',
    fn,
    createHash('sha256').update(credential).digest('hex'),
    staff ?? '',
    time,
  ].join('|');
  return `v1.${time}.${createHmac('sha256', key).update(message).digest('hex')}`;
}
