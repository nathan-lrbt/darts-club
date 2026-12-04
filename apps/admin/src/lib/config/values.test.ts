import { describe, expect, it } from 'vitest';
import { form } from '@/test/fakes';
import { formatValue, hhmm, parseRanges, parseSetting, priceRows, unitOf } from './values';

describe('unitOf', () => {
  it('reads the unit from the setting name and kind', () => {
    expect(unitOf('booking.slot_minutes', 'integer')).toBe('minutes');
    expect(unitOf('booking.horizon_days', 'integer')).toBe('days');
    expect(unitOf('player_qr.validity_seconds', 'integer')).toBe('seconds');
    expect(unitOf('tournaments.default_fee', 'chf')).toBe('chf');
    expect(unitOf('visits.per_day', 'integer')).toBeNull();
  });
});

describe('formatValue and priceRows', () => {
  it('shows single values and lists as text', () => {
    expect(formatValue('integer', 30)).toBe('30');
    expect(formatValue('chf', 40.5)).toBe('40.5');
    expect(formatValue('integer_list', [60, 90, 120])).toBe('60, 90, 120');
    expect(formatValue('chf_rate', { chf: 1, minutes: 5 })).toBe('');
  });
  it('lists prices by increasing duration', () => {
    expect(priceRows({ '120': 55, '60': 35, '90': 45 })).toEqual([
      { minutes: '60', chf: '35' },
      { minutes: '90', chf: '45' },
      { minutes: '120', chf: '55' },
    ]);
    expect(priceRows(null)).toEqual([]);
    expect(priceRows(7)).toEqual([]);
  });
});

describe('parseSetting', () => {
  it('reads whole numbers', () => {
    expect(parseSetting('integer', form({ value: ' 45 ' }))).toBe(45);
    expect(parseSetting('integer', form({ value: '-3' }))).toBe(-3);
    for (const value of ['4.5', 'abc', '', '1e3']) {
      expect(parseSetting('integer', form({ value }))).toBeNull();
    }
    expect(parseSetting('integer', new FormData())).toBeNull();
  });

  it('reads prices with a dot or a comma, at most 2 decimals', () => {
    expect(parseSetting('chf', form({ value: '12,50' }))).toBe(12.5);
    expect(parseSetting('chf', form({ value: '40' }))).toBe(40);
    expect(parseSetting('chf', form({ value: '1.234' }))).toBeNull();
    expect(parseSetting('chf', form({ value: '-1' }))).toBeNull();
  });

  it('reads a list in increasing order', () => {
    expect(parseSetting('integer_list', form({ value: '120, 60;90' }))).toEqual([60, 90, 120]);
    expect(parseSetting('integer_list', form({ value: '60, x' }))).toBeNull();
    expect(parseSetting('integer_list', form({ value: ' ' }))).toBeNull();
  });

  it('reads a price per duration', () => {
    expect(parseSetting('chf_rate', form({ chf: '1', minutes: '5' }))).toEqual({
      chf: 1,
      minutes: 5,
    });
    expect(parseSetting('chf_rate', form({ chf: '1', minutes: '' }))).toBeNull();
  });

  it('reads prices by duration, skipping empty lines', () => {
    const rows = form({
      minutes_0: '60',
      chf_0: '35',
      minutes_1: '',
      chf_1: '',
      minutes_2: '120',
      chf_2: '55.50',
    });
    expect(parseSetting('chf_by_minutes', rows)).toEqual({ '60': 35, '120': 55.5 });
    expect(parseSetting('chf_by_minutes', form({ minutes_0: '60', chf_0: '' }))).toBeNull();
    expect(
      parseSetting(
        'chf_by_minutes',
        form({ minutes_0: '60', chf_0: '1', minutes_1: '60', chf_1: '2' }),
      ),
    ).toBeNull();
    expect(parseSetting('chf_by_minutes', form({ minutes_0: '', chf_0: '' }))).toBeNull();
  });
});

describe('parseRanges', () => {
  it('reads filled pairs and skips empty ones', () => {
    const f = form({ opens_0: '17:00', closes_0: '02:00', opens_1: '', closes_1: '' });
    expect(parseRanges(f, 3)).toEqual([{ opens: '17:00', closes: '02:00' }]);
    expect(parseRanges(new FormData(), 3)).toEqual([]);
  });
  it('refuses a half-filled pair', () => {
    expect(parseRanges(form({ opens_0: '17:00', closes_0: '' }), 2)).toBeNull();
    expect(parseRanges(form({ opens_0: '', closes_0: '18:00' }), 2)).toBeNull();
  });
  it('shortens database times for inputs', () => {
    expect(hhmm('17:00:00')).toBe('17:00');
  });
});
