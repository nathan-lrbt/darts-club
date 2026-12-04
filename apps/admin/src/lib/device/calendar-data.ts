import 'server-only';
import { shapeCalendar, type CalendarData, type CalendarRows } from '@/lib/calendar/data';
import { clubDays } from '@/lib/calendar/time';
import { deviceRpc } from './rpc';
import { unlockedCaller } from './session';

type Answer = {
  ok?: boolean;
  error?: string;
  grace?: number;
  resources?: CalendarRows['resources'];
  bookings?: CalendarRows['bookings'];
  blocks?: CalendarRows['blocks'];
} | null;

/**
 * The calendar on a tablet, as the member who unlocked it: the database checks the
 * signature, the tablet and the member, and returns at most a week.
 */
export async function loadDeviceCalendar(from: string, count: number): Promise<CalendarData> {
  const caller = await unlockedCaller();
  if (!caller) throw new Error('calendar_locked');
  const { start } = clubDays(from, count);
  const { data, error } = await deviceRpc<Answer>(
    'device_calendar',
    caller.secret,
    { p_from: start.toISOString(), p_days: count },
    caller.staff,
  );
  if (error || !data?.ok) throw new Error('calendar_load_failed');
  return shapeCalendar(from, count, {
    resources: data.resources ?? [],
    bookings: data.bookings ?? [],
    blocks: data.blocks ?? [],
    graceMinutes: Number(data.grace ?? 15),
  });
}
