'use server';

import { refresh } from 'next/cache';
import {
  blockedMessage,
  blockOutcome,
  failure,
  parseBlock,
  parseBooking,
  STATUSES,
  UUID,
  type CalendarState,
  type Rpc,
} from '@/lib/calendar/forms';
import { bo } from '@/lib/text';
import { deviceRpc } from './rpc';
import { unlockedCaller } from './session';
import { clearUnlock, extendUnlock, UNLOCK_ERRORS } from './window';

const c = bo.calendar;

/**
 * One change to the calendar on a tablet, confirmed with the PIN of the member who
 * unlocked it. A locked PIN also locks the tablet.
 */
async function act(
  action: 'book' | 'status' | 'block' | 'unblock',
  args: Record<string, unknown>,
  form: FormData,
): Promise<{ refused: CalendarState } | { data: NonNullable<Rpc> }> {
  const caller = await unlockedCaller();
  if (!caller) return { refused: { error: bo.device.lockedOut } };
  const pin = String(form.get('pin') ?? '');
  if (!/^\d{6}$/.test(pin)) return { refused: { error: bo.device.pinFormat } };
  const { data, error } = await deviceRpc<Rpc>(
    'device_calendar_action',
    caller.secret,
    { p_pin: pin, p_action: action, p_args: args },
    caller.staff,
  );
  if (error || !data) return { refused: failure('generic') };
  const code = data.ok ? '' : String(data.error ?? '');
  if (code.startsWith('pin_') || code.startsWith('device_')) {
    // A locked PIN or a refused tablet also locks the tablet.
    if (code === 'pin_locked' || code.startsWith('device_')) await clearUnlock();
    const text = UNLOCK_ERRORS[code.replace(/^pin_/, '')];
    return { refused: text ? { error: text } : failure('generic') };
  }
  await extendUnlock(caller);
  return { data };
}

/** A phone or walk-in booking; a member is found by the database. */
export async function deviceBook(_prev: CalendarState, form: FormData): Promise<CalendarState> {
  const input = parseBooking(form);
  if (!input) return failure('invalid');
  const result = await act(
    'book',
    {
      resource: input.resource,
      starts_at: input.starts_at,
      minutes: input.minutes,
      party: input.party,
      member: input.member || null,
      guest_name: input.member ? null : input.guest_name,
      guest_phone: input.member ? null : input.guest_phone || null,
      note: input.note || null,
    },
    form,
  );
  if ('refused' in result) return result.refused;
  const r = result.data;
  if (!r.ok) return failure(r.error, { min: r.min_party ?? '', max: r.max_party ?? '' });
  refresh();
  return { ok: c.done.booked };
}

/** Arrived, no-show or cancelled; the booking id and status are bound by the page. */
export async function deviceSetBookingStatus(
  booking: string,
  status: string,
  _prev: CalendarState,
  form: FormData,
): Promise<CalendarState> {
  if (!UUID.test(booking) || !STATUSES.includes(status)) return failure('generic');
  const result = await act('status', { booking, status }, form);
  if ('refused' in result) return result.refused;
  if (!result.data.ok) return failure(result.data.error);
  refresh();
  return { ok: c.done.status };
}

/** Blocks resources; overlapping bookings are listed first, as on the back-office. */
export async function deviceBlockResources(
  _prev: CalendarState,
  form: FormData,
): Promise<CalendarState> {
  const input = parseBlock(form);
  if (!input) return failure('invalid');
  const result = await act(
    'block',
    {
      resources: input.resources,
      from: input.from,
      to: input.to,
      reason: input.reason,
      note: input.note || null,
      cancel: input.cancel,
    },
    form,
  );
  if ('refused' in result) return result.refused;
  const outcome = blockOutcome(result.data, input.values);
  if (outcome !== 'done') return outcome;
  refresh();
  return { ok: blockedMessage(result.data) };
}

export async function deviceRemoveBlock(
  block: string,
  _prev: CalendarState,
  form: FormData,
): Promise<CalendarState> {
  if (!UUID.test(block)) return failure('generic');
  const result = await act('unblock', { block }, form);
  if ('refused' in result) return result.refused;
  if (!result.data.ok) return failure('generic');
  refresh();
  return { ok: c.done.unblocked };
}
