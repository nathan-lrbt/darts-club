/**
 * Calendar dates and times in Geneva, whatever the server's time zone. A club day
 * runs from 06:00 to 06:00 the next morning, so a booking at 01:00 belongs to the
 * evening before, as at the bar.
 */
export const TZ = 'Europe/Zurich';
export const DAY_STARTS_AT = '06:00';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isDay = (value: unknown): value is string =>
  typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
export const isTime = (value: unknown): value is string =>
  typeof value === 'string' && TIME.test(value);

/** Today in Geneva, as YYYY-MM-DD. */
export const zurichToday = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);

/** The club day a moment belongs to (days start at 06:00). */
export const clubDay = (at: Date): string => zurichToday(new Date(at.getTime() - 6 * 3_600_000));

/** A calendar day moved by some days. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week holding the day. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((weekday + 6) % 7));
}

/** The UTC offset of Geneva at a moment, in minutes (60 or 120). */
function offsetMinutes(at: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')!.value; // "GMT+01:00"
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

/** The moment of a Geneva wall-clock time on a day. */
export function zurichTime(day: string, time: string): Date {
  const naive = new Date(`${day}T${time}:00Z`);
  const first = new Date(naive.getTime() - offsetMinutes(naive) * 60_000);
  // Around a clock change, the offset at the guess may differ: correct once.
  return new Date(naive.getTime() - offsetMinutes(first) * 60_000);
}

/** The time range of club days [from, from + days). */
export const clubDays = (from: string, days: number): { start: Date; end: Date } => ({
  start: zurichTime(from, DAY_STARTS_AT),
  end: zurichTime(addDays(from, days), DAY_STARTS_AT),
});

/**
 * A start on a club day: times before 06:00 are after midnight, so on the next
 * calendar day.
 */
export const clubStart = (day: string, time: string): Date =>
  zurichTime(time < DAY_STARTS_AT ? addDays(day, 1) : day, time);

/** HH:MM in Geneva. */
export const hhmm = (iso: string): string =>
  new Intl.DateTimeFormat('fr-CH', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );

/** "jeudi 10 décembre 2026". */
export const longDay = (day: string): string =>
  new Intl.DateTimeFormat('fr-CH', { dateStyle: 'full', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** "jeu. 10.12". */
export const shortDay = (day: string): string =>
  new Intl.DateTimeFormat('fr-CH', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
