'use server';

import { refresh } from 'next/cache';
import { requireStaff } from '@/lib/auth/access';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo } from '@/lib/text';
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
} from './forms';

export type { CalendarState, Overlap } from './forms';

const c = bo.calendar;

async function staffClient() {
  await requireStaff();
  return createSupabaseServerClient();
}

const done = (message: string): CalendarState => {
  refresh();
  return { ok: message };
};

/**
 * Finds one member by nickname, or by first and last name (either order). Staff
 * can read profiles; the database checks it.
 */
async function findMember(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  query: string,
): Promise<{ id: string } | { error: string }> {
  const byNick = await supabase.from('profiles').select('id').ilike('nickname', query).limit(2);
  let rows = (byNick.data ?? []) as { id: string }[];
  if (rows.length === 0) {
    const [first, ...rest] = query.split(/\s+/);
    const last = rest.join(' ');
    if (first && last) {
      const byName = await supabase
        .from('profiles')
        .select('id')
        .or(
          `and(first_name.ilike."${first}",last_name.ilike."${last}"),and(first_name.ilike."${last}",last_name.ilike."${first}")`,
        )
        .limit(2);
      rows = (byName.data ?? []) as { id: string }[];
    }
  }
  if (rows.length === 0) return { error: 'member_not_found' };
  if (rows.length > 1) return { error: 'member_ambiguous' };
  return { id: rows[0]!.id };
}

/** A phone or walk-in booking, for a guest or a member. */
export async function staffBook(_prev: CalendarState, form: FormData): Promise<CalendarState> {
  const supabase = await staffClient();
  const input = parseBooking(form);
  if (!input) return failure('invalid');
  let player: string | null = null;
  if (input.member) {
    const found = await findMember(supabase, input.member);
    if ('error' in found) return failure(found.error);
    player = found.id;
  }
  const { data, error } = await supabase.rpc('staff_book', {
    p_resource: input.resource,
    p_starts_at: input.starts_at,
    p_minutes: input.minutes,
    p_party: input.party,
    p_player: player,
    p_guest_name: player ? null : input.guest_name,
    p_guest_phone: player ? null : input.guest_phone || null,
    p_note: input.note || null,
  });
  const result = data as Rpc;
  if (error || !result) return failure('generic');
  if (!result.ok) {
    return failure(result.error, { min: result.min_party ?? '', max: result.max_party ?? '' });
  }
  return done(c.done.booked);
}

/** Arrived, no-show or cancelled; the booking id and status are bound by the page. */
export async function setBookingStatus(
  booking: string,
  status: string,
  _prev: CalendarState,
): Promise<CalendarState> {
  const supabase = await staffClient();
  if (!UUID.test(booking) || !STATUSES.includes(status)) return failure('generic');
  const { data, error } = await supabase.rpc('staff_set_booking_status', {
    p_booking: booking,
    p_status: status,
  });
  const result = data as Rpc;
  if (error || !result) return failure('generic');
  return result.ok ? done(c.done.status) : failure(result.error);
}

/**
 * Blocks resources on a club day. If bookings overlap, they are listed first and
 * nothing is blocked; sent again with `cancel`, the block cancels them.
 */
export async function blockResources(_prev: CalendarState, form: FormData): Promise<CalendarState> {
  const supabase = await staffClient();
  const input = parseBlock(form);
  if (!input) return failure('invalid');
  const { data, error } = await supabase.rpc('staff_block_resources', {
    p_resources: input.resources,
    p_from: input.from,
    p_to: input.to,
    p_reason: input.reason,
    p_note: input.note || null,
    p_cancel_bookings: input.cancel,
  });
  const result = data as Rpc;
  const outcome = error ? failure('generic') : blockOutcome(result, input.values);
  return outcome === 'done' ? done(blockedMessage(result)) : outcome;
}

export async function removeBlock(block: string, _prev: CalendarState): Promise<CalendarState> {
  const supabase = await staffClient();
  if (!UUID.test(block)) return failure('generic');
  const { data, error } = await supabase.rpc('staff_remove_block', { p_block: block });
  return error || !(data as Rpc)?.ok ? failure('generic') : done(c.done.unblocked);
}
