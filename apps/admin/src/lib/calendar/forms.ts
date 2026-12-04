import { field } from '@/lib/auth/code-check';
import { bo, fill } from '@/lib/text';
import { addDays, clubStart, isDay, isTime, zurichTime } from './time';

const c = bo.calendar;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REASONS = ['maintenance', 'private_event', 'tournament', 'other'];
export const STATUSES = ['arrived', 'no_show', 'cancelled'];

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

export type Rpc = { ok?: boolean; error?: string; [key: string]: unknown } | null;

export const failure = (
  code: string | undefined,
  values: Record<string, unknown> = {},
): CalendarState => {
  const messages = c.errors as Record<string, string>;
  const text = (code && messages[code]) || c.errors.generic;
  return {
    error: fill(text, Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]))),
  };
};

export interface BookingInput {
  resource: string;
  starts_at: string;
  minutes: number;
  party: number;
  member: string;
  guest_name: string;
  guest_phone: string;
  note: string;
}

/** A booking form, checked; `member` is a nickname or a first and last name. */
export function parseBooking(form: FormData): BookingInput | null {
  const day = field(form, 'day');
  const resource = field(form, 'resource');
  const time = field(form, 'time');
  const minutes = Number(field(form, 'minutes'));
  const party = Number(field(form, 'party'));
  const guestName = field(form, 'guest_name');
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
    return null;
  }
  return {
    resource,
    starts_at: clubStart(day, time).toISOString(),
    minutes,
    party,
    member,
    guest_name: guestName,
    guest_phone: field(form, 'guest_phone'),
    note: field(form, 'note'),
  };
}

export interface BlockInput {
  resources: string[];
  from: string;
  to: string;
  reason: string;
  note: string;
  cancel: boolean;
  /** The form values, sent again with `cancel` when bookings overlap. */
  values: Record<string, string | string[]>;
}

/** A block form, checked; a range ending before it starts runs past midnight. */
export function parseBlock(form: FormData): BlockInput | null {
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
    return null;
  }
  const start = clubStart(day, from);
  let end = clubStart(day, to);
  if (end <= start) end = zurichTime(addDays(day, 1), to); // runs past midnight
  return {
    resources,
    from: start.toISOString(),
    to: end.toISOString(),
    reason,
    note,
    cancel: form.get('cancel') === 'on',
    values: { day, resources, from, to, reason, note },
  };
}

/** What a block call answered, as the form shows it. */
export function blockOutcome(result: Rpc, values: BlockInput['values']): CalendarState | 'done' {
  if (!result) return failure('generic');
  if (!result.ok && result.error === 'overlaps') {
    return { overlaps: result.bookings as Overlap[], values };
  }
  if (!result.ok) return failure(result.error);
  return 'done';
}

export const blockedMessage = (result: Rpc) => {
  const cancelled = Number(result?.cancelled ?? 0);
  return cancelled ? fill(c.done.blockedCancelled, { count: String(cancelled) }) : c.done.blocked;
};
