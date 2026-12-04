import { supabase } from './supabase';

export type ResourceType = 'electronic_lane' | 'traditional_lane' | 'table';
export const RESOURCE_TYPES: ResourceType[] = ['electronic_lane', 'traditional_lane', 'table'];

export type BookingStatus = 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show';

export interface BookableResource {
  id: string;
  name: string;
  type: ResourceType;
  max_capacity: number;
}

/** What the booking form needs: resources, durations, horizon, cutoff and prices. */
export interface BookingOptions {
  resources: BookableResource[];
  durations: number[];
  horizonDays: number;
  freeCancelMinutes: number;
  prices: Partial<Record<string, unknown>>;
}

export interface Slot {
  starts_at: string;
  resource_ids: string[];
}

export interface MyBooking {
  id: string;
  resource_id: string;
  resource_name: string;
  resource_type: ResourceType;
  starts_at: string;
  ends_at: string;
  party_size: number;
  note: string | null;
  status: BookingStatus;
  late_cancel: boolean;
  cancelled_by: 'player' | 'staff' | 'club' | null;
  upcoming: boolean;
}

export type BookingError =
  | 'unavailable'
  | 'limit_reached'
  | 'party_too_large'
  | 'not_bookable'
  | 'too_late'
  | 'not_found'
  | 'rate_limited'
  | 'invalid';

export type BookResult =
  | { ok: true; booking_id: string; resource_id: string; starts_at: string; ends_at: string }
  | { ok: false; error: BookingError; alternatives?: string[]; max?: number; max_party?: number };

const SETTING_KEYS = [
  'booking.durations_minutes',
  'booking.horizon_days',
  'booking.free_cancel_minutes',
  'prices.electronic_lane',
  'prices.traditional_lane',
];

export const bookingsApi = {
  async options(): Promise<BookingOptions> {
    const [resources, settings] = await Promise.all([
      supabase
        .from('resources')
        .select('id, name, type, max_capacity')
        .order('display_order')
        .order('name'),
      supabase.from('settings').select('key, value').in('key', SETTING_KEYS),
    ]);
    if (resources.error) throw resources.error;
    if (settings.error) throw settings.error;
    const value = (key: string) =>
      (settings.data as { key: string; value: unknown }[]).find((s) => s.key === key)?.value;
    return {
      resources: resources.data as BookableResource[],
      durations: (value('booking.durations_minutes') as number[] | undefined) ?? [60],
      horizonDays: (value('booking.horizon_days') as number | undefined) ?? 30,
      freeCancelMinutes: (value('booking.free_cancel_minutes') as number | undefined) ?? 120,
      prices: {
        electronic_lane: value('prices.electronic_lane'),
        traditional_lane: value('prices.traditional_lane'),
      },
    };
  },

  async slots(type: ResourceType, day: string, party: number, duration: number): Promise<Slot[]> {
    const { data, error } = await supabase.rpc('available_slots', {
      p_type: type,
      p_day: day,
      p_party: party,
      p_duration: duration,
    });
    if (error) throw error;
    return data as Slot[];
  },

  async book(input: {
    type: ResourceType;
    startsAt: string;
    duration: number;
    party: number;
    resourceId: string | null;
    note: string;
  }): Promise<BookResult> {
    const { data, error } = await supabase.rpc('book_resource', {
      p_type: input.type,
      p_starts_at: input.startsAt,
      p_duration: input.duration,
      p_party: input.party,
      p_resource: input.resourceId,
      p_note: input.note.trim() || null,
    });
    if (error) throw error;
    return data as BookResult;
  },

  async modify(id: string, startsAt: string, duration: number, party: number): Promise<BookResult> {
    const { data, error } = await supabase.rpc('modify_booking', {
      p_booking: id,
      p_starts_at: startsAt,
      p_duration: duration,
      p_party: party,
    });
    if (error) throw error;
    return data as BookResult;
  },

  async cancel(id: string): Promise<{ ok: boolean; late?: boolean; error?: BookingError }> {
    const { data, error } = await supabase.rpc('cancel_booking', { p_booking: id });
    if (error) throw error;
    return data as { ok: boolean; late?: boolean; error?: BookingError };
  },

  async mine(): Promise<MyBooking[]> {
    const { data, error } = await supabase.rpc('my_bookings');
    if (error) throw error;
    return data as MyBooking[];
  },
};
export type BookingsApi = typeof bookingsApi;

const pad = (n: number) => String(n).padStart(2, '0');

/** A local calendar day as YYYY-MM-DD. */
export const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The days a player can book: today through the horizon. */
export function bookableDays(horizonDays: number, today: Date = new Date()): string[] {
  return Array.from({ length: horizonDays + 1 }, (_, i) =>
    dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i)),
  );
}

/** HH:MM in local time. */
export const timeOf = (iso: string): string => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** DD.MM in local time, from an ISO time or a YYYY-MM-DD day. */
export const shortDate = (value: string): string => {
  const [y, m, d] = value.length === 10 ? value.split('-').map(Number) : [];
  const date = y ? new Date(y, m! - 1, d!) : new Date(value);
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}`;
};

/** The indicative price in CHF for a duration, or null when none is set (tables). */
export function indicativePrice(
  prices: BookingOptions['prices'],
  type: ResourceType,
  minutes: number,
): number | null {
  const price = prices[type];
  if (!price || typeof price !== 'object') return null;
  if (type === 'electronic_lane') {
    const rate = price as { chf?: number; minutes?: number };
    return rate.chf && rate.minutes
      ? Math.round((rate.chf * minutes * 100) / rate.minutes) / 100
      : null;
  }
  const value = (price as Record<string, number>)[String(minutes)];
  return typeof value === 'number' ? value : null;
}

/** The largest party any active resource of the type holds (0 if none). */
export const maxParty = (resources: BookableResource[], type: ResourceType): number =>
  Math.max(0, ...resources.filter((r) => r.type === type).map((r) => r.max_capacity));

/** Whether cancelling now is after the free-cancellation cutoff. */
export const isLateCancel = (startsAt: string, freeCancelMinutes: number, now = Date.now()) =>
  now > new Date(startsAt).getTime() - freeCancelMinutes * 60_000;
