import { describe, expect, it } from 'vitest';
import {
  addDays,
  clubDay,
  clubDays,
  clubStart,
  hhmm,
  isDay,
  isTime,
  longDay,
  mondayOf,
  shortDay,
  zurichTime,
  zurichToday,
} from './time';

describe('calendar time helpers', () => {
  it('checks days and times', () => {
    expect(isDay('2026-12-10')).toBe(true);
    expect(isDay('2026-13-40')).toBe(false);
    expect(isDay('10.12.2026')).toBe(false);
    expect(isDay(undefined)).toBe(false);
    expect(isTime('19:30')).toBe(true);
    expect(isTime('24:00')).toBe(false);
    expect(isTime('7:30')).toBe(false);
  });

  it('moves days and finds the Monday', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(mondayOf('2026-12-10')).toBe('2026-12-07'); // Thursday
    expect(mondayOf('2026-12-13')).toBe('2026-12-07'); // Sunday
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
  });

  it('converts Geneva wall-clock times, in winter and in summer', () => {
    expect(zurichTime('2026-12-10', '19:00').toISOString()).toBe('2026-12-10T18:00:00.000Z');
    expect(zurichTime('2026-07-10', '19:00').toISOString()).toBe('2026-07-10T17:00:00.000Z');
    // The night the clocks go forward (29 March 2026, 02:00 → 03:00).
    expect(zurichTime('2026-03-29', '12:00').toISOString()).toBe('2026-03-29T10:00:00.000Z');
  });

  it('runs club days from 06:00 to 06:00', () => {
    expect(clubDays('2026-12-10', 1)).toEqual({
      start: new Date('2026-12-10T05:00:00.000Z'),
      end: new Date('2026-12-11T05:00:00.000Z'),
    });
    expect(clubStart('2026-12-10', '19:00').toISOString()).toBe('2026-12-10T18:00:00.000Z');
    expect(clubStart('2026-12-10', '01:30').toISOString()).toBe('2026-12-11T00:30:00.000Z');
    expect(clubDay(new Date('2026-12-11T00:30:00Z'))).toBe('2026-12-10');
    expect(clubDay(new Date('2026-12-11T06:30:00Z'))).toBe('2026-12-11');
    expect(zurichToday(new Date('2026-12-10T23:30:00Z'))).toBe('2026-12-11');
  });

  it('formats in French', () => {
    expect(hhmm('2026-12-10T18:05:00Z')).toBe('19:05');
    expect(longDay('2026-12-10')).toBe('jeudi, 10 décembre 2026');
    expect(shortDay('2026-12-10')).toContain('10.12');
  });
});
