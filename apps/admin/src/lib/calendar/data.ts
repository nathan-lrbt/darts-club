import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { addDays, clubDay, clubDays } from './time';

export interface CalendarResource {
  id: string;
  name: string;
  type: 'electronic_lane' | 'traditional_lane' | 'table';
  min_capacity: number;
  max_capacity: number;
  active: boolean;
}

export interface CalendarBooking {
  id: string;
  resource_id: string;
  starts_at: string;
  ends_at: string;
  party_size: number;
  note: string | null;
  status: 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show';
  /** The member's nickname or name, or the guest's name. */
  who: string;
  guest: boolean;
  phone: string | null;
  /** Not arrived after the grace period: staff confirm the no-show or the arrival. */
  noShowCandidate: boolean;
}

export interface CalendarBlock {
  id: string;
  resource_id: string;
  starts_at: string;
  ends_at: string;
  reason: 'maintenance' | 'private_event' | 'tournament' | 'other';
  note: string | null;
}

export interface CalendarData {
  days: string[];
  resources: CalendarResource[];
  bookings: CalendarBooking[];
  blocks: CalendarBlock[];
}

/** Bounds of a Postgres tstzrange as returned by PostgREST: ["a","b"). */
export function rangeBounds(range: string): { starts_at: string; ends_at: string } {
  const [from, to] = range.slice(1, -1).split(',');
  const clean = (v: string | undefined) => new Date((v ?? '').replace(/"/g, '')).toISOString();
  return { starts_at: clean(from), ends_at: clean(to) };
}

type Profile = {
  first_name: string;
  last_name: string;
  nickname: string | null;
  phone: string | null;
};
export type BookingRow = {
  id: string;
  resource_id: string;
  period: string;
  party_size: number;
  note: string | null;
  status: CalendarBooking['status'];
  guest_name: string | null;
  guest_phone: string | null;
  profiles: Profile | null;
};

export function toBooking(row: BookingRow, graceMinutes: number, now: number): CalendarBooking {
  const { starts_at, ends_at } = rangeBounds(row.period);
  const p = row.profiles;
  return {
    id: row.id,
    resource_id: row.resource_id,
    starts_at,
    ends_at,
    party_size: row.party_size,
    note: row.note,
    status: row.status,
    who: p ? (p.nickname ?? `${p.first_name} ${p.last_name}`) : (row.guest_name ?? ''),
    guest: !p,
    phone: p ? p.phone : row.guest_phone,
    noShowCandidate:
      row.status === 'confirmed' && now >= Date.parse(starts_at) + graceMinutes * 60_000,
  };
}

/** What the database returns for a calendar range, before shaping. */
export interface CalendarRows {
  resources: CalendarResource[];
  bookings: BookingRow[];
  blocks: {
    id: string;
    resource_id: string;
    period: string;
    reason: CalendarBlock['reason'];
    note: string | null;
  }[];
  graceMinutes: number;
}

/** Shapes the rows of `count` club days from `from` for the calendar view. */
export function shapeCalendar(from: string, count: number, rows: CalendarRows): CalendarData {
  const now = Date.now();
  const booked = rows.bookings
    .map((b) => toBooking(b, rows.graceMinutes, now))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const blocked = rows.blocks
    .map((b) => ({
      id: b.id,
      resource_id: b.resource_id,
      reason: b.reason,
      note: b.note,
      ...rangeBounds(b.period),
    }))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  // Inactive resources only appear when something is planned on them.
  const used = new Set([...booked, ...blocked].map((x) => x.resource_id));
  return {
    days: Array.from({ length: count }, (_, i) => addDays(from, i)),
    resources: rows.resources.filter((r) => r.active || used.has(r.id)),
    bookings: booked,
    blocks: blocked,
  };
}

/**
 * Resources, bookings (cancelled ones left out) and blocks of `count` club days
 * from `from`. Staff only: row access is checked by the database.
 */
export async function loadCalendar(from: string, count: number): Promise<CalendarData> {
  const supabase = await createSupabaseServerClient();
  const { start, end } = clubDays(from, count);
  const range = `[${start.toISOString()},${end.toISOString()})`;
  const [resources, bookings, blocks, grace] = await Promise.all([
    supabase
      .from('resources')
      .select('id, name, type, min_capacity, max_capacity, active')
      .order('display_order')
      .order('name'),
    supabase
      .from('bookings')
      .select(
        'id, resource_id, period, party_size, note, status, guest_name, guest_phone, profiles!bookings_player_id_fkey(first_name, last_name, nickname, phone)',
      )
      .overlaps('period', range)
      .neq('status', 'cancelled'),
    supabase
      .from('resource_blocks')
      .select('id, resource_id, period, reason, note')
      .overlaps('period', range),
    supabase
      .from('settings')
      .select('value')
      .eq('key', 'booking.no_show_grace_minutes')
      .maybeSingle(),
  ]);
  if (resources.error || bookings.error || blocks.error) throw new Error('calendar_load_failed');
  return shapeCalendar(from, count, {
    resources: (resources.data ?? []) as CalendarResource[],
    bookings: (bookings.data ?? []) as unknown as BookingRow[],
    blocks: (blocks.data ?? []) as CalendarRows['blocks'],
    graceMinutes: Number(grace.data?.value ?? 15),
  });
}

/** The items of one resource on one club day. */
export function cell<T extends { resource_id: string; starts_at: string }>(
  items: T[],
  resourceId: string,
  day: string,
): T[] {
  return items.filter(
    (x) => x.resource_id === resourceId && clubDay(new Date(x.starts_at)) === day,
  );
}
