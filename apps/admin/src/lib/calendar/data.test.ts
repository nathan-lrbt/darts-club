import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: unknown }>,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    from: (table: string) => {
      const result = state.tables[table] ?? { data: [], error: null };
      const query: Record<string, unknown> = {};
      for (const name of ['select', 'order', 'overlaps', 'neq', 'eq']) query[name] = () => query;
      query.maybeSingle = async () => result;
      query.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
      return query;
    },
  }),
}));

const { cell, loadCalendar, rangeBounds, toBooking } = await import('./data');

const row = (over: Record<string, unknown> = {}) => ({
  id: 'b1',
  resource_id: 'r1',
  period: '["2026-12-10 18:00:00+00","2026-12-10 19:30:00+00")',
  party_size: 4,
  note: null,
  status: 'confirmed' as const,
  guest_name: null,
  guest_phone: null,
  profiles: { first_name: 'Pia', last_name: 'Muster', nickname: null, phone: '+41 79 1' },
  ...over,
});

beforeEach(() => {
  state.tables = {};
});

describe('calendar data', () => {
  it('reads range bounds', () => {
    expect(rangeBounds('["2026-12-10 18:00:00+00","2026-12-10 19:30:00+00")')).toEqual({
      starts_at: '2026-12-10T18:00:00.000Z',
      ends_at: '2026-12-10T19:30:00.000Z',
    });
  });

  it('names members by nickname or name, and guests by their name', () => {
    const before = Date.parse('2026-12-10T18:10:00Z');
    expect(toBooking(row(), 15, before)).toMatchObject({
      who: 'Pia Muster',
      guest: false,
      phone: '+41 79 1',
      noShowCandidate: false,
    });
    expect(
      toBooking(row({ profiles: { ...row().profiles, nickname: 'Pi' } }), 15, before).who,
    ).toBe('Pi');
    expect(
      toBooking(row({ profiles: null, guest_name: 'Caller', guest_phone: '+41 22' }), 15, before),
    ).toMatchObject({ who: 'Caller', guest: true, phone: '+41 22' });
    expect(toBooking(row({ profiles: null }), 15, before).who).toBe('');
  });

  it('flags a booking not arrived after the grace period', () => {
    const after = Date.parse('2026-12-10T18:15:00Z');
    expect(toBooking(row(), 15, after).noShowCandidate).toBe(true);
    expect(toBooking(row({ status: 'arrived' }), 15, after).noShowCandidate).toBe(false);
  });

  it('picks the items of a resource on a club day (after midnight included)', () => {
    const items = [
      { resource_id: 'r1', starts_at: '2026-12-10T18:00:00Z' },
      { resource_id: 'r1', starts_at: '2026-12-11T00:30:00Z' }, // 01:30, same club day
      { resource_id: 'r1', starts_at: '2026-12-11T18:00:00Z' },
      { resource_id: 'r2', starts_at: '2026-12-10T18:00:00Z' },
    ];
    expect(cell(items, 'r1', '2026-12-10')).toHaveLength(2);
  });

  it('loads resources, bookings and blocks, hiding unused inactive resources', async () => {
    state.tables = {
      resources: {
        data: [
          {
            id: 'r1',
            name: 'T1',
            type: 'traditional_lane',
            min_capacity: 1,
            max_capacity: 8,
            active: true,
          },
          {
            id: 'r2',
            name: 'T2',
            type: 'traditional_lane',
            min_capacity: 1,
            max_capacity: 8,
            active: false,
          },
          {
            id: 'r3',
            name: 'T3',
            type: 'traditional_lane',
            min_capacity: 1,
            max_capacity: 8,
            active: false,
          },
        ],
        error: null,
      },
      bookings: {
        data: [
          row({ id: 'b2', period: '["2026-12-10 20:00:00+00","2026-12-10 21:00:00+00")' }),
          row(),
        ],
        error: null,
      },
      resource_blocks: {
        data: [
          {
            id: 'k1',
            resource_id: 'r2',
            period: '["2026-12-10 17:00:00+00","2026-12-10 22:00:00+00")',
            reason: 'maintenance',
            note: null,
          },
        ],
        error: null,
      },
      settings: { data: { value: 20 }, error: null },
    };
    const data = await loadCalendar('2026-12-07', 7);
    expect(data.days).toHaveLength(7);
    expect(data.days[6]).toBe('2026-12-13');
    expect(data.resources.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(data.bookings.map((b) => b.id)).toEqual(['b1', 'b2']);
    expect(data.blocks[0]).toMatchObject({ id: 'k1', starts_at: '2026-12-10T17:00:00.000Z' });
  });

  it('works without a grace setting, and fails loudly when a read fails', async () => {
    state.tables = { settings: { data: null, error: null } };
    expect((await loadCalendar('2026-12-10', 1)).resources).toEqual([]);
    state.tables = { bookings: { data: null, error: { message: 'denied' } } };
    await expect(loadCalendar('2026-12-10', 1)).rejects.toThrow('calendar_load_failed');
  });
});
