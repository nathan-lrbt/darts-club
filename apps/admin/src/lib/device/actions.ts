'use server';

import { cookies } from 'next/headers';
import {
  cardError,
  isPlayerToken,
  isUuid,
  noticeFor,
  type CardAction,
  type CardResult,
  type PlayerCard,
} from '@/lib/scan/card';
import { bo } from '@/lib/text';
import { DEVICE_COOKIE, DEVICE_SECRET, deviceCookieOptions } from './cookie';
import { deviceRpc } from './rpc';
import { deviceSecret, unlockedCaller } from './session';
import { UNLOCK_COOKIE, unlockCookieOptions, unlockValue } from './unlock';

export type PairState = { error: string } | { paired: true };
export type UnlockState = { error: string } | { unlocked: true } | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

const UNLOCK_ERRORS: Record<string, string> = {
  wrong: bo.device.pinWrong,
  locked: bo.device.pinLocked,
  no_pin: bo.device.pinNone,
  device_suspended: bo.device.suspended,
  device_revoked: bo.device.revoked,
  device_unknown: bo.device.notEnrolled,
};

/** Checks a staff member's PIN on this tablet, then opens the 60-second unlock window. */
export async function unlockDevice(_prev: UnlockState, form: FormData): Promise<UnlockState> {
  const d = bo.device;
  const staff = String(form.get('staff') ?? '');
  const pin = String(form.get('pin') ?? '');
  const secret = await deviceSecret();
  if (!secret) return { error: d.notEnrolled };
  if (!UUID.test(staff)) return { error: d.unavailable };
  if (!/^\d{6}$/.test(pin)) return { error: d.pinFormat };
  const { data, error } = await deviceRpc<{ ok?: boolean; error?: string }>(
    'device_unlock',
    secret,
    { p_pin: pin },
    staff,
  );
  if (error || !data) return { error: d.unavailable };
  if (!data.ok) return { error: UNLOCK_ERRORS[data.error ?? ''] ?? d.unavailable };
  (await cookies()).set(UNLOCK_COOKIE, unlockValue(secret, staff), unlockCookieOptions());
  return { unlocked: true };
}

/** Locks the tablet: the next action needs a PIN again. */
export async function lockDevice(): Promise<void> {
  (await cookies()).set(UNLOCK_COOKIE, '', { ...unlockCookieOptions(), maxAge: 0 });
}

/** Keeps the unlock window open while someone uses the tablet. */
export async function keepUnlocked(): Promise<{ unlocked: boolean }> {
  const caller = await unlockedCaller();
  if (!caller) return { unlocked: false };
  await extend(caller);
  return { unlocked: true };
}

type Caller = { secret: string; staff: string };
type CardAnswer = ({ ok?: boolean; error?: string } & Partial<PlayerCard>) | null;

const LOCKED_OUT: CardResult = { ok: false, error: bo.device.lockedOut, rescan: true };

/** Keeps the unlock window open after each successful step. */
async function extend(caller: Caller) {
  (await cookies()).set(
    UNLOCK_COOKIE,
    unlockValue(caller.secret, caller.staff),
    unlockCookieOptions(),
  );
}

/** Loads the card as the member who unlocked the tablet. */
async function loadDeviceCard(caller: Caller, token: string, notice?: string): Promise<CardResult> {
  const { data, error } = await deviceRpc<CardAnswer>(
    'device_player_card',
    caller.secret,
    { p_player_token: token },
    caller.staff,
  );
  if (error || !data) return cardError('generic');
  if (!data.ok) {
    if (data.error && data.error in UNLOCK_ERRORS) {
      return { ok: false, error: UNLOCK_ERRORS[data.error]!, rescan: true };
    }
    return cardError(data.error, data);
  }
  await extend(caller);
  const { ok: _ok, ...card } = data;
  return { ok: true, card: card as PlayerCard, ...(notice ? { notice } : {}) };
}

/**
 * Opens a scanned player's card on the tablet as the staff member who unlocked it (the
 * database checks the signature, the tablet and the code again).
 */
export async function openDeviceCard(token: string): Promise<CardResult> {
  const caller = await unlockedCaller();
  if (!caller) return LOCKED_OUT;
  if (!isPlayerToken(token)) return cardError('invalid');
  return loadDeviceCard(caller, token);
}

const ACTIONS: readonly CardAction[] = ['check_in', 'validate', 'increment', 'redeem'];

/**
 * One action from the card on the tablet, confirmed with the acting member's PIN in the
 * same request. A locked PIN also locks the tablet.
 */
export async function actOnDeviceCard(
  token: string,
  action: CardAction,
  id = '',
  pin = '',
): Promise<CardResult> {
  const caller = await unlockedCaller();
  if (!caller) return LOCKED_OUT;
  if (!isPlayerToken(token)) return cardError('invalid');
  if (!ACTIONS.includes(action) || (action !== 'check_in' && !isUuid(id))) {
    return cardError('generic');
  }
  if (!/^\d{6}$/.test(pin)) return { ok: false, error: bo.device.pinFormat, rescan: false };

  const { data, error } = await deviceRpc<
    { ok?: boolean; error?: string } & Record<string, unknown>
  >(
    'device_card_action',
    caller.secret,
    { p_pin: pin, p_player_token: token, p_action: action, p_id: id || null },
    caller.staff,
  );
  if (error || !data) return cardError('generic');
  if (!data.ok) {
    const code = data.error ?? '';
    if (code === 'pin_wrong') return { ok: false, error: bo.device.pinWrong, rescan: false };
    if (code === 'pin_no_pin') return { ok: false, error: bo.device.pinNone, rescan: false };
    if (code === 'pin_locked') {
      await lockDevice();
      return { ok: false, error: bo.device.pinLocked, rescan: true };
    }
    const device = code.replace(/^pin_/, '');
    if (device in UNLOCK_ERRORS) return { ok: false, error: UNLOCK_ERRORS[device]!, rescan: true };
    return cardError(code, data);
  }
  return loadDeviceCard(caller, token, noticeFor(action, data));
}
