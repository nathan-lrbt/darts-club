/**
 * Settings values (task 5.4): how each kind is shown in a form and read back. The
 * database checks the value again (kind, range, 2 decimals for CHF).
 */
export type SettingKind = 'integer' | 'integer_list' | 'chf' | 'chf_rate' | 'chf_by_minutes';

export interface SettingRow {
  key: string;
  kind: SettingKind;
  value: unknown;
  min_value: number;
  max_value: number;
}

export type Unit = 'minutes' | 'days' | 'seconds' | 'chf' | null;

/** The unit shown next to a value, from the setting's name. */
export function unitOf(key: string, kind: SettingKind): Unit {
  if (kind === 'chf') return 'chf';
  if (/_minutes$/.test(key)) return 'minutes';
  if (/_days$/.test(key)) return 'days';
  if (/_seconds$/.test(key)) return 'seconds';
  return null;
}

/** Rows of a "price by duration" setting, by increasing duration. */
export function priceRows(value: unknown): { minutes: string; chf: string }[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>)
    .map(([minutes, chf]) => ({ minutes, chf: String(chf) }))
    .sort((a, b) => Number(a.minutes) - Number(b.minutes));
}

/** The text an input starts with, for the kinds edited in one field. */
export function formatValue(kind: SettingKind, value: unknown): string {
  if (kind === 'integer_list' && Array.isArray(value)) return value.join(', ');
  if (kind === 'integer' || kind === 'chf') return String(value);
  return '';
}

const INTEGER = /^-?\d{1,9}$/;
const CHF = /^\d{1,7}([.,]\d{1,2})?$/;

const integer = (text: string): number | null => (INTEGER.test(text) ? Number(text) : null);
const chf = (text: string): number | null =>
  CHF.test(text) ? Number(text.replace(',', '.')) : null;
const text = (form: FormData, name: string): string => {
  const v = form.get(name);
  return typeof v === 'string' ? v.trim() : '';
};

/** Reads a setting from its form; null when the text cannot be a value of this kind. */
export function parseSetting(kind: SettingKind, form: FormData): unknown {
  switch (kind) {
    case 'integer':
      return integer(text(form, 'value'));
    case 'chf':
      return chf(text(form, 'value'));
    case 'integer_list': {
      const parts = text(form, 'value')
        .split(/[\s,;]+/)
        .filter(Boolean);
      const values = parts.map(integer);
      if (values.length === 0 || values.some((v) => v === null)) return null;
      return (values as number[]).sort((a, b) => a - b);
    }
    case 'chf_rate': {
      const price = chf(text(form, 'chf'));
      const minutes = integer(text(form, 'minutes'));
      return price === null || minutes === null ? null : { chf: price, minutes };
    }
    case 'chf_by_minutes': {
      const result: Record<string, number> = {};
      for (let i = 0; form.has(`minutes_${i}`); i++) {
        const m = text(form, `minutes_${i}`);
        const p = text(form, `chf_${i}`);
        if (!m && !p) continue;
        const minutes = integer(m);
        const price = chf(p);
        if (minutes === null || price === null || String(minutes) in result) return null;
        result[String(minutes)] = price;
      }
      return Object.keys(result).length ? result : null;
    }
  }
}

export interface Range {
  opens: string;
  closes: string;
}

/**
 * Reads up to `count` opening ranges (fields opens_i / closes_i). Empty pairs are
 * skipped; a half-filled pair returns null.
 */
export function parseRanges(form: FormData, count: number): Range[] | null {
  const ranges: Range[] = [];
  for (let i = 0; i < count; i++) {
    const opens = text(form, `opens_${i}`);
    const closes = text(form, `closes_${i}`);
    if (!opens && !closes) continue;
    if (!opens || !closes) return null;
    ranges.push({ opens, closes });
  }
  return ranges;
}

/** "17:00:00" → "17:00", for time inputs. */
export const hhmm = (time: string): string => time.slice(0, 5);
