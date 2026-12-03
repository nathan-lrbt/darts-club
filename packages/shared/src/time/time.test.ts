import { describe, expect, it } from 'vitest';
import {
  addDays,
  formatChf,
  formatDate,
  formatTime,
  visitDay,
  zurichDate,
  zurichOffsetMinutes,
  zurichParts,
  zurichToUtc,
} from './index';

const utc = (iso: string) => new Date(iso);

describe('zurichDate / zurichParts', () => {
  it('uses Zurich time, not UTC, around midnight', () => {
    // 23:30 UTC on 5 Dec is 00:30 on 6 Dec in Zurich (winter, UTC+1).
    expect(zurichDate(utc('2026-12-05T23:30:00Z'))).toBe('2026-12-06');
    // 22:30 UTC on 5 Jul is 00:30 on 6 Jul in Zurich (summer, UTC+2).
    expect(zurichDate(utc('2026-07-05T22:30:00Z'))).toBe('2026-07-06');
    expect(zurichParts(utc('2026-12-05T23:30:00Z'))).toEqual({
      year: 2026,
      month: 12,
      day: 6,
      hour: 0,
      minute: 30,
    });
  });
});

describe('addDays', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('visitDay', () => {
  it('counts after-midnight moments before the cutoff toward the previous day', () => {
    // Sunday 6 Dec 01:30 Zurich → Saturday 5 Dec opening.
    expect(visitDay(utc('2026-12-06T00:30:00Z'))).toBe('2026-12-05');
  });

  it('switches to the new day at the cutoff', () => {
    expect(visitDay(utc('2026-12-06T02:59:00Z'), '04:00')).toBe('2026-12-05'); // 03:59 local
    expect(visitDay(utc('2026-12-06T03:00:00Z'), '04:00')).toBe('2026-12-06'); // 04:00 local
    expect(visitDay(utc('2026-12-06T01:00:00Z'), '02:00')).toBe('2026-12-06'); // 02:00 local
  });

  it('keeps evening moments on the same day', () => {
    expect(visitDay(utc('2026-12-05T22:45:00Z'))).toBe('2026-12-05'); // 23:45 local
  });

  it('handles the spring-forward night (29 Mar 2026, 02:00 → 03:00)', () => {
    expect(visitDay(utc('2026-03-29T00:59:00Z'))).toBe('2026-03-28'); // 01:59 CET
    expect(visitDay(utc('2026-03-29T01:00:00Z'))).toBe('2026-03-28'); // 03:00 CEST
    expect(visitDay(utc('2026-03-29T02:00:00Z'))).toBe('2026-03-29'); // 04:00 CEST
  });

  it('handles the fall-back night (25 Oct 2026, 03:00 → 02:00)', () => {
    expect(visitDay(utc('2026-10-25T00:30:00Z'))).toBe('2026-10-24'); // 02:30 CEST
    expect(visitDay(utc('2026-10-25T01:30:00Z'))).toBe('2026-10-24'); // 02:30 CET (repeated hour)
    expect(visitDay(utc('2026-10-25T03:00:00Z'))).toBe('2026-10-25'); // 04:00 CET
  });

  it('rejects malformed cutoffs', () => {
    expect(() => visitDay(new Date(), '4am')).toThrow(RangeError);
    expect(() => visitDay(new Date(), '24:00')).toThrow(RangeError);
  });
});

describe('zurichOffsetMinutes', () => {
  it('is +60 in winter and +120 in summer', () => {
    expect(zurichOffsetMinutes(utc('2026-01-15T12:00:00Z'))).toBe(60);
    expect(zurichOffsetMinutes(utc('2026-07-15T12:00:00Z'))).toBe(120);
  });
});

describe('zurichToUtc', () => {
  it('converts winter and summer wall times', () => {
    expect(zurichToUtc('2026-12-05', '19:00').toISOString()).toBe('2026-12-05T18:00:00.000Z');
    expect(zurichToUtc('2026-07-05', '19:00').toISOString()).toBe('2026-07-05T17:00:00.000Z');
  });

  it('moves non-existent spring-forward times one hour later', () => {
    expect(zurichToUtc('2026-03-29', '02:30').toISOString()).toBe('2026-03-29T01:30:00.000Z'); // 03:30 CEST
  });

  it('returns the first occurrence of a repeated fall-back time', () => {
    expect(zurichToUtc('2026-10-25', '02:30').toISOString()).toBe('2026-10-25T00:30:00.000Z'); // 02:30 CEST
  });

  it('handles midnight', () => {
    expect(zurichToUtc('2026-12-06', '00:00').toISOString()).toBe('2026-12-05T23:00:00.000Z');
  });
});

describe('formatChf', () => {
  it.each([
    [1234.5, "CHF 1'234.50"],
    [0, 'CHF 0.00'],
    [5, 'CHF 5.00'],
    [999.999, "CHF 1'000.00"],
    [1234567.891, "CHF 1'234'567.89"],
    [-12.3, '-CHF 12.30'],
    [-0.001, 'CHF 0.00'],
    [0.1 + 0.2, 'CHF 0.30'],
  ])('formats %s as %s', (amount, expected) => {
    expect(formatChf(amount)).toBe(expected);
  });

  it('rejects non-finite amounts', () => {
    expect(() => formatChf(Number.NaN)).toThrow(RangeError);
    expect(() => formatChf(Infinity)).toThrow(RangeError);
  });
});

describe('formatDate / formatTime', () => {
  const moment = utc('2026-12-05T23:30:00Z'); // Sun 6 Dec 00:30 Zurich

  it('formats in Zurich time in each language', () => {
    expect(formatTime(moment, 'fr')).toBe('00:30');
    expect(formatTime(moment, 'en')).toBe('00:30');
    expect(formatDate(moment, 'fr')).toMatch(/dim.*6.*déc.*2026/);
    expect(formatDate(moment, 'en')).toMatch(/Sun.*6.*Dec.*2026/);
  });
});
