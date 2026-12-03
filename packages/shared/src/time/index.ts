/**
 * Date, time and money helpers. The club runs on Europe/Zurich time; every
 * computation that depends on "which day" goes through these helpers (and their
 * SQL counterparts) so midnight and DST edge cases are handled in one place.
 */
export const CLUB_TIME_ZONE = 'Europe/Zurich';

export type LocalParts = { year: number; month: number; day: number; hour: number; minute: number };

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: CLUB_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Wall-clock parts of `date` in Europe/Zurich. */
export function zurichParts(date: Date): LocalParts {
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(partsFormatter.formatToParts(date).find((p) => p.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** ISO calendar date (YYYY-MM-DD) of `date` in Europe/Zurich. */
export function zurichDate(date: Date): string {
  const p = zurichParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Add `days` to an ISO calendar date. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function parseHhMm(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new RangeError(`Invalid time "${value}", expected HH:MM`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * The opening ("visit") day a moment belongs to. Moments after midnight but before
 * `cutoff` (the latest closing time, local HH:MM) count toward the previous day.
 */
export function visitDay(date: Date, cutoff = '04:00'): string {
  const p = zurichParts(date);
  const day = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return p.hour * 60 + p.minute < parseHhMm(cutoff) ? addDays(day, -1) : day;
}

/** Offset of Europe/Zurich from UTC at `date`, in minutes (60 in winter, 120 in summer). */
export function zurichOffsetMinutes(date: Date): number {
  const p = zurichParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round((asUtc - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000);
}

/**
 * The instant of a Zurich wall-clock time. In the spring-forward gap (02:00–02:59)
 * the time is moved forward by one hour; in the autumn overlap the first
 * (summer-time) occurrence is returned.
 */
export function zurichToUtc(isoDate: string, time: string): Date {
  const minutes = parseHhMm(time);
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const naive = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  // Try the summer offset first, then the winter one; keep the first that round-trips.
  for (const offset of [120, 60]) {
    const candidate = new Date(naive - offset * 60_000);
    const p = zurichParts(candidate);
    if (p.hour * 60 + p.minute === minutes && zurichDate(candidate) === isoDate) return candidate;
  }
  // Non-existent local time (spring-forward gap): one hour later in summer time.
  return new Date(naive - 60 * 60_000);
}

export type AppLanguage = 'fr' | 'en';
const intlLocale = (lang: AppLanguage): string => (lang === 'en' ? 'en-CH' : 'fr-CH');

/** Format an amount in CHF as `CHF 1'234.50` (Swiss style, same in both languages). */
export function formatChf(amount: number): string {
  if (!Number.isFinite(amount)) throw new RangeError('Amount must be a finite number');
  const cents = Math.round(Math.abs(amount) * 100);
  const francs = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  const sign = amount < 0 && cents > 0 ? '-' : '';
  return `${sign}CHF ${francs}.${pad(cents % 100)}`;
}

/** Localized date in Zurich time, e.g. "ven. 5 déc. 2026" / "Fri, 5 Dec 2026". */
export function formatDate(date: Date, lang: AppLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(lang), {
    timeZone: CLUB_TIME_ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

/** Localized 24-hour time in Zurich time, e.g. "19:30". */
export function formatTime(date: Date, lang: AppLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(lang), {
    timeZone: CLUB_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}
