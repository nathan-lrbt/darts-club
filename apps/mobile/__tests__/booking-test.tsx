import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { BookingFlow, MyBookingsScreen } from '@/components/Booking';
import type { BookingOptions, MyBooking, Slot } from '@/lib/bookings';

const mockRpc = jest.fn();
const mockFrom = jest.fn();
jest.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...a: unknown[]) => mockRpc(...a),
    from: (...a: unknown[]) => mockFrom(...a),
  },
}));

/* eslint-disable @typescript-eslint/no-require-imports -- import after the mocks */
const lib = require('@/lib/bookings') as typeof import('@/lib/bookings');
/* eslint-enable @typescript-eslint/no-require-imports */

const today = new Date();
const at = (days: number, hours: number, minutes = 0) =>
  new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + days,
    hours,
    minutes,
  ).toISOString();

const options = (): BookingOptions => ({
  resources: [
    { id: 'e1', name: 'E1', type: 'electronic_lane', max_capacity: 6 },
    { id: 't1', name: 'T1', type: 'traditional_lane', max_capacity: 8 },
    { id: 't2', name: 'T2', type: 'traditional_lane', max_capacity: 8 },
  ],
  durations: [60, 90, 120],
  horizonDays: 30,
  freeCancelMinutes: 120,
  prices: { electronic_lane: { chf: 1, minutes: 5 }, traditional_lane: { '60': 35, '90': 45 } },
});

const slots = (): Slot[] => [
  { starts_at: at(1, 18), resource_ids: ['e1'] },
  { starts_at: at(1, 19), resource_ids: ['e1'] },
];

function booking(id: string, overrides: Partial<MyBooking> = {}): MyBooking {
  return {
    id,
    resource_id: 't1',
    resource_name: 'T1',
    resource_type: 'traditional_lane',
    starts_at: at(2, 19),
    ends_at: at(2, 20, 30),
    party_size: 4,
    note: null,
    status: 'confirmed',
    late_cancel: false,
    cancelled_by: null,
    upcoming: true,
    ...overrides,
  };
}

function fakeApi(overrides: Partial<Record<string, jest.Mock>> = {}) {
  return {
    options: jest.fn(async () => options()),
    slots: jest.fn(async () => slots()),
    book: jest.fn(),
    modify: jest.fn(),
    cancel: jest.fn(),
    mine: jest.fn(async () => [] as MyBooking[]),
    ...overrides,
  } as unknown as Parameters<typeof BookingFlow>[0]['api'] & Record<string, jest.Mock>;
}

const press = async (name: string) => fireEvent.press(screen.getByRole('button', { name }));

describe('bookings library', () => {
  beforeEach(() => {
    mockRpc.mockReset();
    mockFrom.mockReset();
  });

  it('reads the options from resources and public settings', async () => {
    const order2 = jest.fn(async () => ({ data: options().resources, error: null }));
    const settings = [
      { key: 'booking.durations_minutes', value: [60, 90] },
      { key: 'booking.horizon_days', value: 14 },
      { key: 'booking.free_cancel_minutes', value: 60 },
      { key: 'prices.traditional_lane', value: { '60': 35 } },
    ];
    mockFrom.mockImplementation((table: string) =>
      table === 'resources'
        ? { select: () => ({ order: () => ({ order: order2 }) }) }
        : { select: () => ({ in: async () => ({ data: settings, error: null }) }) },
    );
    const o = await lib.bookingsApi.options();
    expect(o).toMatchObject({ durations: [60, 90], horizonDays: 14, freeCancelMinutes: 60 });
    expect(o.prices.traditional_lane).toEqual({ '60': 35 });
    expect(o.resources).toHaveLength(3);
  });

  it('falls back to defaults and throws read errors', async () => {
    mockFrom.mockImplementation((table: string) =>
      table === 'resources'
        ? { select: () => ({ order: () => ({ order: async () => ({ data: [], error: null }) }) }) }
        : { select: () => ({ in: async () => ({ data: [], error: null }) }) },
    );
    expect(await lib.bookingsApi.options()).toMatchObject({
      durations: [60],
      horizonDays: 30,
      freeCancelMinutes: 120,
    });
    mockFrom.mockImplementation((table: string) =>
      table === 'resources'
        ? {
            select: () => ({
              order: () => ({ order: async () => ({ data: null, error: new Error('r') }) }),
            }),
          }
        : { select: () => ({ in: async () => ({ data: [], error: null }) }) },
    );
    await expect(lib.bookingsApi.options()).rejects.toThrow('r');
    mockFrom.mockImplementation((table: string) =>
      table === 'resources'
        ? { select: () => ({ order: () => ({ order: async () => ({ data: [], error: null }) }) }) }
        : { select: () => ({ in: async () => ({ data: null, error: new Error('s') }) }) },
    );
    await expect(lib.bookingsApi.options()).rejects.toThrow('s');
  });

  it('calls the booking functions with their parameters and throws server errors', async () => {
    mockRpc.mockResolvedValue({ data: { ok: true }, error: null });
    await lib.bookingsApi.slots('table', '2026-12-10', 4, 90);
    expect(mockRpc).toHaveBeenLastCalledWith('available_slots', {
      p_type: 'table',
      p_day: '2026-12-10',
      p_party: 4,
      p_duration: 90,
    });
    await lib.bookingsApi.book({
      type: 'table',
      startsAt: 'S',
      duration: 60,
      party: 2,
      resourceId: null,
      note: '  ',
    });
    expect(mockRpc).toHaveBeenLastCalledWith('book_resource', {
      p_type: 'table',
      p_starts_at: 'S',
      p_duration: 60,
      p_party: 2,
      p_resource: null,
      p_note: null,
    });
    await lib.bookingsApi.modify('b1', 'S', 90, 3);
    expect(mockRpc).toHaveBeenLastCalledWith('modify_booking', {
      p_booking: 'b1',
      p_starts_at: 'S',
      p_duration: 90,
      p_party: 3,
    });
    await lib.bookingsApi.cancel('b1');
    expect(mockRpc).toHaveBeenLastCalledWith('cancel_booking', { p_booking: 'b1' });
    await lib.bookingsApi.mine();
    expect(mockRpc).toHaveBeenLastCalledWith('my_bookings');

    mockRpc.mockResolvedValue({ data: null, error: new Error('boom') });
    for (const call of [
      () => lib.bookingsApi.slots('table', 'd', 1, 60),
      () =>
        lib.bookingsApi.book({
          type: 'table',
          startsAt: 'S',
          duration: 60,
          party: 2,
          resourceId: 'x',
          note: 'n',
        }),
      () => lib.bookingsApi.modify('b', 'S', 60, 2),
      () => lib.bookingsApi.cancel('b'),
      () => lib.bookingsApi.mine(),
    ]) {
      await expect(call()).rejects.toThrow('boom');
    }
  });

  it('computes days, times, prices, capacity and late cancellation', () => {
    expect(lib.bookableDays(2, new Date(2026, 11, 31))).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(lib.timeOf(new Date(2026, 11, 4, 9, 5).toISOString())).toBe('09:05');
    expect(lib.shortDate('2026-12-04')).toBe('04.12');
    expect(lib.shortDate(new Date(2026, 0, 9, 20).toISOString())).toBe('09.01');
    const prices = options().prices;
    expect(lib.indicativePrice(prices, 'electronic_lane', 90)).toBe(18);
    expect(lib.indicativePrice(prices, 'traditional_lane', 90)).toBe(45);
    expect(lib.indicativePrice(prices, 'traditional_lane', 120)).toBeNull();
    expect(lib.indicativePrice(prices, 'table', 60)).toBeNull();
    expect(lib.indicativePrice({ electronic_lane: { chf: 1 } }, 'electronic_lane', 60)).toBeNull();
    expect(lib.maxParty(options().resources, 'traditional_lane')).toBe(8);
    expect(lib.maxParty(options().resources, 'table')).toBe(0);
    const start = new Date(2026, 11, 4, 20).toISOString();
    expect(lib.isLateCancel(start, 120, new Date(2026, 11, 4, 17).getTime())).toBe(false);
    expect(lib.isLateCancel(start, 120, new Date(2026, 11, 4, 19).getTime())).toBe(true);
  });
});

describe('BookingFlow', () => {
  it('books the chosen time, lane and note, then confirms with the price', async () => {
    const api = fakeApi({
      slots: jest.fn(async () => [{ starts_at: at(1, 19), resource_ids: ['t1', 't2'] }]),
      book: jest.fn(async () => ({
        ok: true,
        booking_id: 'b1',
        resource_id: 't2',
        starts_at: at(1, 19),
        ends_at: at(1, 20, 30),
      })),
    });
    const onShowBookings = jest.fn();
    await render(<BookingFlow api={api} onShowBookings={onShowBookings} />);
    await screen.findByText('19:00');
    // Defaults: the first type, today, 2 people, the first duration.
    expect(api.slots).toHaveBeenLastCalledWith('electronic_lane', lib.dayKey(today), 2, 60);
    expect(screen.getByText('Prix indicatif : CHF 12, à payer sur place')).toBeTruthy();

    await press('Piste traditionnelle');
    await press(
      lib.shortDate(
        lib.dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)),
      ),
    );
    await press('Une personne de plus');
    await press('Une personne de plus');
    await press('90 min');
    await waitFor(() =>
      expect(api.slots).toHaveBeenLastCalledWith('traditional_lane', lib.bookableDays(1)[1], 4, 90),
    );
    expect(screen.getByTestId('party-size')).toHaveTextContent('4');
    await screen.findByText('19:00');
    await press('19:00');
    await press('T2');
    await fireEvent.changeText(screen.getByLabelText('Remarque (facultatif)'), 'Anniversaire');
    await press('Réserver');

    const done = within(await screen.findByTestId('booking-done'));
    expect(api.book).toHaveBeenCalledWith({
      type: 'traditional_lane',
      startsAt: at(1, 19),
      duration: 90,
      party: 4,
      resourceId: 't2',
      note: 'Anniversaire',
    });
    expect(done.getByText("C'est réservé !")).toBeTruthy();
    expect(done.getByText('T2')).toBeTruthy();
    expect(done.getByText('Prix indicatif : CHF 45, à payer sur place')).toBeTruthy();
    await press('Mes réservations');
    expect(onShowBookings).toHaveBeenCalled();
    await press('Nouvelle réservation');
    expect(await screen.findByText('19:00')).toBeTruthy();
  });

  it('when the slot was just taken, says so and offers other times', async () => {
    const api = fakeApi({
      book: jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          error: 'unavailable',
          alternatives: [at(1, 20), at(1, 17, 30)],
        })
        .mockResolvedValueOnce({
          ok: true,
          booking_id: 'b2',
          resource_id: 'e1',
          starts_at: at(1, 20),
          ends_at: at(1, 21),
        }),
    });
    await render(<BookingFlow api={api} onShowBookings={jest.fn()} />);
    await fireEvent.press(await screen.findByText('19:00'));
    await press('Réserver');

    expect(await screen.findByText("Ce créneau vient d'être pris.")).toBeTruthy();
    expect(screen.getByText('Autres heures libres :')).toBeTruthy();
    await waitFor(() => expect(api.slots).toHaveBeenCalledTimes(2)); // the list is refreshed
    await press('20:00');
    await press('Réserver');
    expect(await screen.findByText("C'est réservé !")).toBeTruthy();
    expect(api.book).toHaveBeenLastCalledWith(expect.objectContaining({ startsAt: at(1, 20) }));
  });

  it.each([
    [{ ok: false, error: 'limit_reached', max: 3 }, 'Vous avez déjà 3 réservations à venir'],
    [
      { ok: false, error: 'party_too_large', max_party: 6 },
      '6 personnes au maximum par réservation.',
    ],
    [{ ok: false, error: 'invalid' }, 'Impossible de joindre le club. Réessayez.'],
    [{ ok: false, error: 'rate_limited' }, "Trop d'essais. Réessayez dans une minute."],
  ])('explains a refusal (%j)', async (result, text) => {
    const api = fakeApi({ book: jest.fn(async () => result) });
    await render(<BookingFlow api={api} onShowBookings={jest.fn()} />);
    await fireEvent.press(await screen.findByText('18:00'));
    await press('Réserver');
    expect(
      await screen.findByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
    ).toBeTruthy();
  });

  it('says when the club cannot be reached while booking', async () => {
    const api = fakeApi({ book: jest.fn(async () => Promise.reject(new Error('net'))) });
    await render(<BookingFlow api={api} onShowBookings={jest.fn()} />);
    await fireEvent.press(await screen.findByText('18:00'));
    await press('Réserver');
    expect(await screen.findByText('Impossible de joindre le club. Réessayez.')).toBeTruthy();
  });

  it('explains the maximum party instead of searching', async () => {
    const api = fakeApi();
    await render(<BookingFlow api={api} onShowBookings={jest.fn()} />);
    await screen.findByText('18:00');
    for (let i = 0; i < 5; i += 1) await press('Une personne de plus'); // 7 > 6 on electronic lanes
    expect(
      await screen.findByText(/6 personnes au maximum par réservation\. Pour un groupe/),
    ).toBeTruthy();
    expect(api.slots).not.toHaveBeenLastCalledWith('electronic_lane', expect.anything(), 7, 60);
    await press('Une personne de moins');
    expect(await screen.findByText('18:00')).toBeTruthy();
  });

  it('says when nothing is free, and retries when the times fail to load', async () => {
    const api = fakeApi({
      slots: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('net'))
        .mockResolvedValue(slots()),
    });
    await render(<BookingFlow api={api} onShowBookings={jest.fn()} />);
    expect(await screen.findByText(/Plus rien de libre ce jour-là/)).toBeTruthy();
    await press('90 min');
    expect(await screen.findByText('Impossible de joindre le club. Réessayez.')).toBeTruthy();
    await press('Réessayer');
    expect(await screen.findByText('18:00')).toBeTruthy();
  });

  it('retries when the options fail to load', async () => {
    const api = fakeApi({
      options: jest.fn().mockRejectedValueOnce(new Error('net')).mockResolvedValue(options()),
    });
    await render(<BookingFlow api={api} onShowBookings={jest.fn()} />);
    expect(await screen.findByText('Impossible de charger les réservations.')).toBeTruthy();
    await press('Réessayer');
    expect(await screen.findByText('18:00')).toBeTruthy();
  });

  it('moves a booking, keeping its type, party and duration', async () => {
    const api = fakeApi({
      modify: jest.fn(async () => ({
        ok: true,
        booking_id: 'b1',
        resource_id: 't1',
        starts_at: at(1, 18),
        ends_at: at(1, 19, 30),
      })),
    });
    const onShowBookings = jest.fn();
    await render(<BookingFlow api={api} editing={booking('b1')} onShowBookings={onShowBookings} />);
    await screen.findByText('18:00');
    expect(api.slots).toHaveBeenLastCalledWith('traditional_lane', lib.dayKey(today), 4, 90);
    expect(screen.queryByText('Quoi')).toBeNull();
    await fireEvent.press(screen.getByText('18:00'));
    await press('Enregistrer le changement');
    expect(await screen.findByText('Réservation modifiée')).toBeTruthy();
    expect(api.modify).toHaveBeenCalledWith('b1', at(1, 18), 90, 4);
    expect(screen.queryByText('Nouvelle réservation')).toBeNull();
  });

  it('falls back to the first duration when the booking length is no longer offered', async () => {
    const api = fakeApi();
    await render(
      <BookingFlow
        api={api}
        editing={booking('b1', { ends_at: at(2, 19, 45) })}
        onShowBookings={jest.fn()}
      />,
    );
    await screen.findByText('18:00');
    expect(api.slots).toHaveBeenLastCalledWith('traditional_lane', lib.dayKey(today), 4, 60);
  });
});

describe('MyBookingsScreen', () => {
  const list = () => [
    booking('soon', { starts_at: at(0, 23, 59), ends_at: at(1, 1) }),
    booking('later'),
    booking('club', { upcoming: false, status: 'cancelled', cancelled_by: 'club' }),
    booking('late', {
      upcoming: false,
      status: 'cancelled',
      cancelled_by: 'player',
      late_cancel: true,
    }),
    booking('missed', { upcoming: false, status: 'no_show' }),
  ];

  it('lists upcoming bookings first, then past ones with their status', async () => {
    const api = fakeApi({ mine: jest.fn(async () => list()) });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    expect(await screen.findByText('À venir')).toBeTruthy();
    expect(screen.getByText('Passées')).toBeTruthy();
    expect(
      within(screen.getByTestId('booking-club')).getByText('Annulée par le club'),
    ).toBeTruthy();
    expect(within(screen.getByTestId('booking-late')).getByText('Annulation tardive')).toBeTruthy();
    expect(within(screen.getByTestId('booking-missed')).getByText('Absence')).toBeTruthy();
    expect(within(screen.getByTestId('booking-later')).getByText('Confirmée')).toBeTruthy();
    expect(within(screen.getByTestId('booking-later')).getByText('T1 · 4 pers.')).toBeTruthy();
    expect(
      within(screen.getByTestId('booking-club')).queryByText('Annuler la réservation'),
    ).toBeNull();
  });

  it('cancels for free well before the start', async () => {
    const api = fakeApi({
      mine: jest.fn(async () => list()),
      cancel: jest.fn(async () => ({ ok: true, late: false })),
    });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    const card = within(await screen.findByTestId('booking-later'));
    await fireEvent.press(card.getByText('Annuler la réservation'));
    expect(card.getByText("L'annulation est gratuite.")).toBeTruthy();
    await fireEvent.press(card.getByText('Garder'));
    expect(card.queryByText("L'annulation est gratuite.")).toBeNull();
    await fireEvent.press(card.getByText('Annuler la réservation'));
    await fireEvent.press(card.getByText('Oui, annuler'));
    expect(await screen.findByText('Réservation annulée.')).toBeTruthy();
    expect(api.cancel).toHaveBeenCalledWith('later');
    expect(api.mine).toHaveBeenCalledTimes(2);
  });

  it('warns about a late cancellation and hides Change after the cutoff', async () => {
    const soon = booking('soon', {
      starts_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      ends_at: new Date(Date.now() + 120 * 60_000).toISOString(),
    });
    const api = fakeApi({
      mine: jest.fn(async () => [soon]),
      cancel: jest.fn(async () => ({ ok: false, error: 'not_found' })),
    });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    const card = within(await screen.findByTestId('booking-soon'));
    expect(card.queryByText('Modifier')).toBeNull();
    await fireEvent.press(card.getByText('Annuler la réservation'));
    expect(card.getByText(/Moins de 2 h avant le début/)).toBeTruthy();
    await fireEvent.press(card.getByText('Oui, annuler'));
    expect(await screen.findByText('Cette réservation ne peut plus être changée.')).toBeTruthy();
  });

  it('says when a cancellation cannot reach the club', async () => {
    const api = fakeApi({
      mine: jest.fn(async () => [booking('later')]),
      cancel: jest.fn(async () => Promise.reject(new Error('net'))),
    });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    const card = within(await screen.findByTestId('booking-later'));
    await fireEvent.press(card.getByText('Annuler la réservation'));
    await fireEvent.press(card.getByText('Oui, annuler'));
    expect(await screen.findByText('Impossible de joindre le club. Réessayez.')).toBeTruthy();
  });

  it('opens the change form and comes back to the list', async () => {
    const api = fakeApi({ mine: jest.fn(async () => [booking('later')]) });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    await fireEvent.press(within(await screen.findByTestId('booking-later')).getByText('Modifier'));
    expect(await screen.findByText('18:00')).toBeTruthy();
    await press('Retour à mes réservations');
    expect(await screen.findByTestId('booking-later')).toBeTruthy();
  });

  it('comes back to the list after a change is saved', async () => {
    const api = fakeApi({
      mine: jest.fn(async () => [booking('later')]),
      modify: jest.fn(async () => ({
        ok: true,
        booking_id: 'later',
        resource_id: 't1',
        starts_at: at(1, 18),
        ends_at: at(1, 19),
      })),
    });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    await fireEvent.press(within(await screen.findByTestId('booking-later')).getByText('Modifier'));
    await fireEvent.press(await screen.findByText('18:00'));
    await press('Enregistrer le changement');
    await screen.findByText('Réservation modifiée');
    await press('Mes réservations');
    expect(await screen.findByTestId('booking-later')).toBeTruthy();
  });

  it('shows an empty list, and retries after a load error', async () => {
    const api = fakeApi({
      mine: jest.fn().mockRejectedValueOnce(new Error('net')).mockResolvedValue([]),
    });
    await render(<MyBookingsScreen api={api} refreshKey={0} />);
    expect(await screen.findByText('Impossible de charger les réservations.')).toBeTruthy();
    await press('Réessayer');
    expect(await screen.findByText("Aucune réservation pour l'instant.")).toBeTruthy();
  });
});
