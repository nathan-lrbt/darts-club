import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import { fakeSupabase, form, type FakeSupabase } from '@/test/fakes';

const state = vi.hoisted(() => ({
  supabase: null as unknown,
  requireStaff: vi.fn(),
  refresh: vi.fn(),
  profiles: [] as { id: string }[][],
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/auth/access', () => ({ requireStaff: () => state.requireStaff() }));
vi.mock('next/cache', () => ({ refresh: () => state.refresh() }));

const { staffBook, setBookingStatus, blockResources, removeBlock } = await import('./actions');

const c = bo.calendar;
const R1 = '0b9f3b0e-8a52-4a4b-9a43-1f6c2c3d4e5f';
const R2 = '1b9f3b0e-8a52-4a4b-9a43-1f6c2c3d4e5f';
const P1 = '2b9f3b0e-8a52-4a4b-9a43-1f6c2c3d4e5f';
let sb: FakeSupabase;
let answer: unknown;
let filters: string[];

beforeEach(() => {
  sb = fakeSupabase();
  answer = { ok: true };
  filters = [];
  state.profiles = [];
  sb.rpc.mockImplementation(async () => ({ data: answer, error: null }));
  const query = {
    select: () => query,
    ilike: (_c: string, v: string) => (filters.push(`ilike:${v}`), query),
    or: (v: string) => (filters.push(`or:${v}`), query),
    limit: async () => ({ data: state.profiles.shift() ?? [] }),
  };
  state.supabase = { ...sb, from: vi.fn(() => query) };
  state.requireStaff.mockReset().mockResolvedValue({ status: 'ready', role: 'staff' });
  state.refresh.mockReset();
});

const booking = (over: Record<string, string> = {}) =>
  form({
    day: '2026-12-10',
    resource: R1,
    time: '19:00',
    minutes: '90',
    party: '4',
    guest_name: 'Caller',
    guest_phone: '+41 22 000 00 00',
    member: '',
    note: '',
    ...over,
  });

describe('staffBook', () => {
  it('books for a guest at the Geneva time and refreshes', async () => {
    expect(await staffBook(undefined, booking())).toEqual({ ok: c.done.booked });
    expect(state.requireStaff).toHaveBeenCalled();
    expect(sb.rpc).toHaveBeenCalledWith('staff_book', {
      p_resource: R1,
      p_starts_at: '2026-12-10T18:00:00.000Z',
      p_minutes: 90,
      p_party: 4,
      p_player: null,
      p_guest_name: 'Caller',
      p_guest_phone: '+41 22 000 00 00',
      p_note: null,
    });
    expect(state.refresh).toHaveBeenCalled();
  });

  it('puts times after midnight on the next calendar day', async () => {
    await staffBook(undefined, booking({ time: '01:00', guest_phone: '', note: 'Late' }));
    expect(sb.rpc).toHaveBeenCalledWith(
      'staff_book',
      expect.objectContaining({
        p_starts_at: '2026-12-11T00:00:00.000Z',
        p_guest_phone: null,
        p_note: 'Late',
      }),
    );
  });

  it('links a member found by nickname, or by name in either order', async () => {
    state.profiles = [[{ id: P1 }]];
    await staffBook(undefined, booking({ guest_name: '', member: 'Pia' }));
    expect(sb.rpc).toHaveBeenCalledWith(
      'staff_book',
      expect.objectContaining({ p_player: P1, p_guest_name: null, p_guest_phone: null }),
    );
    state.profiles = [[], [{ id: P1 }]];
    await staffBook(undefined, booking({ guest_name: '', member: 'Pia Muster' }));
    expect(filters.at(-1)).toBe(
      'or:and(first_name.ilike."Pia",last_name.ilike."Muster"),and(first_name.ilike."Muster",last_name.ilike."Pia")',
    );
  });

  it('explains a missing or ambiguous member', async () => {
    state.profiles = [[]];
    expect(await staffBook(undefined, booking({ guest_name: '', member: 'Nobody' }))).toEqual({
      error: c.errors.member_not_found,
    });
    state.profiles = [[{ id: P1 }, { id: R1 }]];
    expect(await staffBook(undefined, booking({ guest_name: '', member: 'Pi' }))).toEqual({
      error: c.errors.member_ambiguous,
    });
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('refuses invalid fields without calling the database', async () => {
    const invalid: Record<string, string>[] = [
      { day: '10.12.2026' },
      { resource: 'x' },
      { time: '25:00' },
      { minutes: 'abc' },
      { guest_name: '' },
      { member: 'Pia' }, // a guest and a member
      { guest_name: '', member: 'a,b' },
    ];
    for (const over of invalid) {
      expect(await staffBook(undefined, booking(over))).toEqual({ error: c.errors.invalid });
    }
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('explains refusals from the database', async () => {
    answer = { ok: false, error: 'party_size', min_party: 2, max_party: 8 };
    expect(await staffBook(undefined, booking())).toEqual({
      error: fill(c.errors.party_size, { min: '2', max: '8' }),
    });
    answer = { ok: false, error: 'unavailable' };
    expect(await staffBook(undefined, booking())).toEqual({ error: c.errors.unavailable });
    answer = { ok: false, error: 'something_new' };
    expect(await staffBook(undefined, booking())).toEqual({ error: c.errors.generic });
    answer = null;
    expect(await staffBook(undefined, booking())).toEqual({ error: c.errors.generic });
    expect(state.refresh).not.toHaveBeenCalled();
  });
});

describe('setBookingStatus', () => {
  it('changes the status and refreshes', async () => {
    expect(await setBookingStatus(R1, 'arrived', undefined)).toEqual({ ok: c.done.status });
    expect(sb.rpc).toHaveBeenCalledWith('staff_set_booking_status', {
      p_booking: R1,
      p_status: 'arrived',
    });
  });
  it('refuses unknown values, and explains refused changes', async () => {
    expect(await setBookingStatus('x', 'arrived', undefined)).toEqual({ error: c.errors.generic });
    expect(await setBookingStatus(R1, 'completed', undefined)).toEqual({
      error: c.errors.generic,
    });
    answer = { ok: false, error: 'invalid_change' };
    expect(await setBookingStatus(R1, 'no_show', undefined)).toEqual({
      error: c.errors.invalid_change,
    });
    answer = null;
    expect(await setBookingStatus(R1, 'cancelled', undefined)).toEqual({
      error: c.errors.generic,
    });
  });
});

const block = (over: Record<string, string> = {}, resources = [R1, R2]) => {
  const f = form({
    day: '2026-12-12',
    from: '18:00',
    to: '23:00',
    reason: 'private_event',
    note: 'Company',
    ...over,
  });
  for (const r of resources) f.append('resources', r);
  return f;
};

describe('blockResources', () => {
  it('lists overlapping bookings first, keeping the values to send again', async () => {
    const overlaps = [{ id: 'b1', resource_id: R1, starts_at: 'a', ends_at: 'b', party_size: 2 }];
    answer = { ok: false, error: 'overlaps', bookings: overlaps };
    expect(await blockResources(undefined, block())).toEqual({
      overlaps,
      values: {
        day: '2026-12-12',
        resources: [R1, R2],
        from: '18:00',
        to: '23:00',
        reason: 'private_event',
        note: 'Company',
      },
    });
    expect(sb.rpc).toHaveBeenCalledWith('staff_block_resources', {
      p_resources: [R1, R2],
      p_from: '2026-12-12T17:00:00.000Z',
      p_to: '2026-12-12T22:00:00.000Z',
      p_reason: 'private_event',
      p_note: 'Company',
      p_cancel_bookings: false,
    });
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it('blocks and cancels when asked, past midnight if the end is earlier', async () => {
    answer = { ok: true, cancelled: 2 };
    expect(
      await blockResources(
        undefined,
        block({ from: '22:00', to: '02:00', note: '', cancel: 'on' }),
      ),
    ).toEqual({ ok: fill(c.done.blockedCancelled, { count: '2' }) });
    expect(sb.rpc).toHaveBeenCalledWith(
      'staff_block_resources',
      expect.objectContaining({
        p_from: '2026-12-12T21:00:00.000Z',
        p_to: '2026-12-13T01:00:00.000Z',
        p_note: null,
        p_cancel_bookings: true,
      }),
    );
    answer = { ok: true, cancelled: 0 };
    expect(await blockResources(undefined, block({ from: '03:00', to: '05:00' }))).toEqual({
      ok: c.done.blocked,
    });
    expect(sb.rpc).toHaveBeenLastCalledWith(
      'staff_block_resources',
      expect.objectContaining({
        p_from: '2026-12-13T02:00:00.000Z',
        p_to: '2026-12-13T04:00:00.000Z',
      }),
    );
  });

  it('refuses invalid fields, and explains refusals', async () => {
    for (const f of [
      block({}, []),
      block({}, ['x']),
      block({ reason: 'party' }),
      block({ to: '' }),
    ]) {
      expect(await blockResources(undefined, f)).toEqual({ error: c.errors.invalid });
    }
    expect(sb.rpc).not.toHaveBeenCalled();
    answer = { ok: false, error: 'already_blocked' };
    expect(await blockResources(undefined, block())).toEqual({ error: c.errors.already_blocked });
    answer = null;
    expect(await blockResources(undefined, block())).toEqual({ error: c.errors.generic });
  });
});

describe('removeBlock', () => {
  it('removes a block and refreshes', async () => {
    expect(await removeBlock(R1, undefined)).toEqual({ ok: c.done.unblocked });
    expect(sb.rpc).toHaveBeenCalledWith('staff_remove_block', { p_block: R1 });
  });
  it('reports failures', async () => {
    expect(await removeBlock('x', undefined)).toEqual({ error: c.errors.generic });
    answer = { ok: false };
    expect(await removeBlock(R1, undefined)).toEqual({ error: c.errors.generic });
  });
});
