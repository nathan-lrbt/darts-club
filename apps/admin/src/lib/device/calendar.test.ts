import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import { fakeCookies, form } from '@/test/fakes';

const state = vi.hoisted(() => ({
  cookies: null as unknown as ReturnType<typeof import('@/test/fakes').fakeCookies>,
  deviceRpc: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => state.cookies }));
vi.mock('next/cache', () => ({ refresh: state.refresh }));
vi.mock('./rpc', () => ({ deviceRpc: state.deviceRpc }));
vi.mock('./signing', () => ({ deviceKey: () => 'k'.repeat(64) }));

const { deviceBook, deviceSetBookingStatus, deviceBlockResources, deviceRemoveBlock } =
  await import('./calendar');
const { loadDeviceCalendar } = await import('./calendar-data');
const { unlockValue } = await import('./unlock');

const c = bo.calendar;
const SECRET = 'cd'.repeat(32);
const STAFF = '11111111-1111-1111-1111-111111111111';
const LANE = '22222222-2222-2222-2222-222222222222';
const BOOKING = '33333333-3333-3333-3333-333333333333';

const answer = (data: unknown, error: unknown = null) =>
  state.deviceRpc.mockResolvedValueOnce({ data, error });

beforeEach(() => {
  state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, STAFF) });
  state.deviceRpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  state.refresh.mockReset();
});

const booking = (extra: Record<string, string> = {}) =>
  form({
    day: '2031-03-04',
    resource: LANE,
    time: '18:00',
    minutes: '60',
    party: '3',
    guest_name: 'Caller',
    guest_phone: '',
    member: '',
    note: '',
    pin: '482915',
    ...extra,
  });

describe('deviceBook', () => {
  it('books with the PIN as the member who unlocked the tablet', async () => {
    expect(await deviceBook(undefined, booking())).toEqual({ ok: c.done.booked });
    expect(state.deviceRpc).toHaveBeenCalledWith(
      'device_calendar_action',
      SECRET,
      {
        p_pin: '482915',
        p_action: 'book',
        p_args: expect.objectContaining({
          resource: LANE,
          minutes: 60,
          party: 3,
          guest_name: 'Caller',
          member: null,
        }),
      },
      STAFF,
    );
    expect(state.refresh).toHaveBeenCalled();
    expect(state.cookies.set).toHaveBeenCalledWith(
      'dc_unlock',
      expect.stringContaining(STAFF),
      expect.anything(),
    );
  });
  it('lets the database find a member', async () => {
    await deviceBook(undefined, booking({ guest_name: '', member: 'Pia17' }));
    expect(state.deviceRpc.mock.calls[0]![2].p_args).toMatchObject({
      member: 'Pia17',
      guest_name: null,
      guest_phone: null,
    });
  });
  it('checks the form, the PIN format and the unlock window first', async () => {
    expect(await deviceBook(undefined, booking({ time: 'x' }))).toEqual({
      error: c.errors.invalid,
    });
    expect(await deviceBook(undefined, booking({ pin: '12' }))).toEqual({
      error: bo.device.pinFormat,
    });
    state.cookies = fakeCookies({ dc_device: SECRET });
    expect(await deviceBook(undefined, booking())).toEqual({ error: bo.device.lockedOut });
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('explains refusals', async () => {
    answer({ ok: false, error: 'party_size', min_party: 2, max_party: 8 });
    expect(await deviceBook(undefined, booking())).toEqual({
      error: fill(c.errors.party_size, { min: '2', max: '8' }),
    });
    answer({ ok: false, error: 'member_not_found' });
    expect(await deviceBook(undefined, booking())).toEqual({ error: c.errors.member_not_found });
    answer(null, { message: 'boom' });
    expect(await deviceBook(undefined, booking())).toEqual({ error: c.errors.generic });
    expect(state.refresh).not.toHaveBeenCalled();
  });
  it('refuses a wrong PIN; a locked PIN or a refused tablet also locks it', async () => {
    answer({ ok: false, error: 'pin_wrong' });
    expect(await deviceBook(undefined, booking())).toEqual({ error: bo.device.pinWrong });
    expect(state.cookies.set).not.toHaveBeenCalled();
    answer({ ok: false, error: 'pin_locked' });
    expect(await deviceBook(undefined, booking())).toEqual({ error: bo.device.pinLocked });
    expect(state.cookies.set).toHaveBeenLastCalledWith(
      'dc_unlock',
      '',
      expect.objectContaining({ maxAge: 0 }),
    );
    // The tablet is locked now: unlock it again for the next cases.
    expect(await deviceBook(undefined, booking())).toEqual({ error: bo.device.lockedOut });
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, STAFF) });
    answer({ ok: false, error: 'device_revoked' });
    expect(await deviceBook(undefined, booking())).toEqual({ error: bo.device.revoked });
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, STAFF) });
    answer({ ok: false, error: 'device_unauthorized' });
    expect(await deviceBook(undefined, booking())).toEqual({ error: c.errors.generic });
  });
});

describe('deviceSetBookingStatus and deviceRemoveBlock', () => {
  const pin = form({ pin: '482915' });
  it('changes a status with the PIN', async () => {
    expect(await deviceSetBookingStatus(BOOKING, 'arrived', undefined, pin)).toEqual({
      ok: c.done.status,
    });
    expect(state.deviceRpc.mock.calls[0]![2]).toEqual({
      p_pin: '482915',
      p_action: 'status',
      p_args: { booking: BOOKING, status: 'arrived' },
    });
    answer({ ok: false, error: 'invalid_change' });
    expect(await deviceSetBookingStatus(BOOKING, 'arrived', undefined, pin)).toEqual({
      error: c.errors.invalid_change,
    });
    answer({ ok: false, error: 'pin_wrong' });
    expect(await deviceSetBookingStatus(BOOKING, 'arrived', undefined, pin)).toEqual({
      error: bo.device.pinWrong,
    });
    expect(await deviceSetBookingStatus('x', 'arrived', undefined, pin)).toEqual({
      error: c.errors.generic,
    });
    expect(await deviceSetBookingStatus(BOOKING, 'party', undefined, pin)).toEqual({
      error: c.errors.generic,
    });
  });
  it('removes a block with the PIN', async () => {
    expect(await deviceRemoveBlock(BOOKING, undefined, pin)).toEqual({ ok: c.done.unblocked });
    expect(state.deviceRpc.mock.calls[0]![2].p_args).toEqual({ block: BOOKING });
    answer({ ok: false });
    expect(await deviceRemoveBlock(BOOKING, undefined, pin)).toEqual({ error: c.errors.generic });
    answer({ ok: false, error: 'pin_no_pin' });
    expect(await deviceRemoveBlock(BOOKING, undefined, pin)).toEqual({ error: bo.device.pinNone });
    expect(await deviceRemoveBlock('x', undefined, pin)).toEqual({ error: c.errors.generic });
  });
});

describe('deviceBlockResources', () => {
  const block = (extra: Record<string, string> = {}) =>
    form({
      day: '2031-03-04',
      resources: LANE,
      from: '18:30',
      to: '01:00',
      reason: 'tournament',
      note: '',
      pin: '482915',
      ...extra,
    });
  it('blocks past midnight with the PIN', async () => {
    answer({ ok: true, cancelled: 0 });
    expect(await deviceBlockResources(undefined, block())).toEqual({ ok: c.done.blocked });
    const args = state.deviceRpc.mock.calls[0]![2].p_args;
    expect(args).toMatchObject({ resources: [LANE], reason: 'tournament', cancel: false });
    expect(Date.parse(args.to) - Date.parse(args.from)).toBe(6.5 * 3600_000);
  });
  it('lists overlapping bookings first, then cancels them', async () => {
    const overlap = { id: BOOKING, resource_id: LANE, starts_at: 'a', ends_at: 'b', party_size: 2 };
    answer({ ok: false, error: 'overlaps', bookings: [overlap] });
    expect(await deviceBlockResources(undefined, block())).toMatchObject({
      overlaps: [overlap],
      values: { resources: [LANE], from: '18:30' },
    });
    answer({ ok: true, cancelled: 1 });
    expect(await deviceBlockResources(undefined, block({ cancel: 'on' }))).toEqual({
      ok: fill(c.done.blockedCancelled, { count: '1' }),
    });
    expect(state.deviceRpc.mock.calls[1]![2].p_args.cancel).toBe(true);
  });
  it('checks the form and explains refusals', async () => {
    expect(await deviceBlockResources(undefined, block({ reason: 'party' }))).toEqual({
      error: c.errors.invalid,
    });
    answer({ ok: false, error: 'already_blocked' });
    expect(await deviceBlockResources(undefined, block())).toEqual({
      error: c.errors.already_blocked,
    });
    answer({ ok: false, error: 'pin_wrong' });
    expect(await deviceBlockResources(undefined, block())).toEqual({ error: bo.device.pinWrong });
  });
});

describe('loadDeviceCalendar', () => {
  it('loads the days as the member who unlocked the tablet', async () => {
    answer({
      ok: true,
      grace: 15,
      resources: [
        {
          id: LANE,
          name: 'T1',
          type: 'traditional_lane',
          min_capacity: 1,
          max_capacity: 8,
          active: true,
        },
      ],
      bookings: [
        {
          id: BOOKING,
          resource_id: LANE,
          period: '["2031-03-04 17:00:00+00","2031-03-04 18:00:00+00")',
          party_size: 3,
          note: null,
          status: 'confirmed',
          guest_name: null,
          guest_phone: null,
          profiles: { first_name: 'Pia', last_name: 'L', nickname: 'Pia17', phone: '+41' },
        },
      ],
      blocks: [],
    });
    const data = await loadDeviceCalendar('2031-03-04', 1);
    expect(state.deviceRpc).toHaveBeenCalledWith(
      'device_calendar',
      SECRET,
      { p_from: expect.any(String), p_days: 1 },
      STAFF,
    );
    expect(data.days).toEqual(['2031-03-04']);
    expect(data.bookings[0]).toMatchObject({ who: 'Pia17', phone: '+41', guest: false });
  });
  it('fails without an open window or an answer', async () => {
    answer({ ok: false, error: 'device_revoked' });
    await expect(loadDeviceCalendar('2031-03-04', 1)).rejects.toThrow('calendar_load_failed');
    answer({ ok: true });
    expect((await loadDeviceCalendar('2031-03-04', 7)).resources).toEqual([]);
    state.cookies = fakeCookies({ dc_device: SECRET });
    await expect(loadDeviceCalendar('2031-03-04', 1)).rejects.toThrow('calendar_locked');
  });
});
