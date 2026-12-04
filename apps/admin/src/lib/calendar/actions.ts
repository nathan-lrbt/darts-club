'use server';

import { refresh } from 'next/cache';
import { requireStaff } from '@/lib/auth/access';
import { field } from '@/lib/auth/code-check';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { addDays, clubStart, isDay, isTime, zurichTime } from './time';

const c = bo.calendar;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REASONS = ['maintenance', 'private_event', 'tournament', 'other'];
const STATUSES = ['arrived', 'no_show', 'cancelled'];

export interface Overlap {
  id: string;
  resource_id: string;
  starts_at: string;
  ends_at: string;
  party_size: number;
}

/** Outcome shown next to the form that was sent. */
export type CalendarState =
  | { ok: string }
  | { error: string }
  | { overlaps: Overlap[]; values: Record<string, string | string[]> }
  | undefined;

type Rpc = { ok?: boolean; error?: string; [key: string]: unknown } | null;

const failure = (code: string | undefined, values: Record<string, unknown> = {}): CalendarState => {
  const messages = c.errors as Record<string, string>;
  const text = (code && messages[code]) || c.errors.generic;
  return {
    error: fill(text, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]))),
  };
};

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
  const day = field(form, 'day');
  const resource = field(form, 'resource');
  const time = field(form, 'time');
  const minutes = Number(field(form, 'minutes'));
  const party = Number(field(form, 'party'));
  const guestName = field(form, 'guest_name');
  const guestPhone = field(form, 'guest_phone');
  const member = field(form, 'member');
  if (
    !isDay(day) ||
    !UUID.test(resource) ||
    !isTime(time) ||
    !Number.isInteger(minutes) ||
    !Number.isInteger(party) ||
    !!guestName === !!member ||
    member.length > 80 ||
    /[",()\\]/.test(member)
  ) {
    return failure('invalid');
  }
  let player: string | null = null;
  if (member) {
    const found = await findMember(supabase, member);
    if ('error' in found) return failure(found.error);
    player = found.id;
  }
  const { data, error } = await supabase.rpc('staff_book', {
    p_resource: resource,
    p_starts_at: clubStart(day, time).toISOString(),
    p_minutes: minutes,
    p_party: party,
    p_player: player,
    p_guest_name: player ? null : guestName,
    p_guest_phone: player ? null : guestPhone || null,
    p_note: field(form, 'note') || null,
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
  const day = field(form, 'day');
  const resources = form.getAll('resources').map(String);
  const from = field(form, 'from');
  const to = field(form, 'to');
  const reason = field(form, 'reason');
  const note = field(form, 'note');
  if (
    !isDay(day) ||
    resources.length === 0 ||
    resources.some((r) => !UUID.test(r)) ||
    !isTime(from) ||
    !isTime(to) ||
    !REASONS.includes(reason)
  ) {
    return failure('invalid');
  }
  const start = clubStart(day, from);
  let end = clubStart(day, to);
  if (end <= start) end = zurichTime(addDays(day, 1), to); // runs past midnight
  const { data, error } = await supabase.rpc('staff_block_resources', {
    p_resources: resources,
    p_from: start.toISOString(),
    p_to: end.toISOString(),
    p_reason: reason,
    p_note: note || null,
    p_cancel_bookings: form.get('cancel') === 'on',
  });
  const result = data as Rpc;
  if (error || !result) return failure('generic');
  if (!result.ok && result.error === 'overlaps') {
    return {
      overlaps: result.bookings as Overlap[],
      values: { day, resources, from, to, reason, note },
    };
  }
  if (!result.ok) return failure(result.error);
  const cancelled = Number(result.cancelled ?? 0);
  return done(
    cancelled ? fill(c.done.blockedCancelled, { count: String(cancelled) }) : c.done.blocked,
  );
}

export async function removeBlock(block: string, _prev: CalendarState): Promise<CalendarState> {
  const supabase = await staffClient();
  if (!UUID.test(block)) return failure('generic');
  const { data, error } = await supabase.rpc('staff_remove_block', { p_block: block });
  return error || !(data as Rpc)?.ok ? failure('generic') : done(c.done.unblocked);
}
