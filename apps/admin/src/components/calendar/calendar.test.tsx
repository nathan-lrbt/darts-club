import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarState } from '@/lib/calendar/actions';
import type { CalendarData } from '@/lib/calendar/data';
import { bo, fill } from '@/lib/text';

const c = bo.calendar;
const state = vi.hoisted(() => ({
  refresh: vi.fn(),
  handler: null as null | (() => void),
  subscribed: vi.fn(),
  status: undefined as undefined | ((status: string) => void),
  removed: vi.fn(),
  data: null as unknown,
  loaded: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: state.refresh }) }));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: unknown;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children as never}
    </a>
  ),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    const channel = {
      on: (_type: string, _filter: unknown, cb: () => void) => {
        state.handler = cb;
        return channel;
      },
      subscribe: (cb: (status: string) => void) => {
        state.subscribed();
        state.status = cb;
        return channel;
      },
    };
    return { channel: () => channel, removeChannel: state.removed };
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseEnv: () => ({ url: 'http://db.test', key: 'pk' }),
}));
vi.mock('@/lib/calendar/actions', () => ({
  staffBook: vi.fn(),
  blockResources: vi.fn(),
  setBookingStatus: vi.fn(),
  removeBlock: vi.fn(),
}));
vi.mock('@/lib/calendar/data', async () => {
  const actual = await vi.importActual<typeof import('@/lib/calendar/data')>('@/lib/calendar/data');
  return {
    ...actual,
    loadCalendar: async (from: string, count: number) => {
      state.loaded(from, count);
      return state.data;
    },
  };
});

const { ActionButton, BlockForm, StaffBookingForm } = await import('./CalendarForms');
const { LiveRefresh, REFRESH_DELAY_MS } = await import('./LiveRefresh');
const { CalendarView } = await import('./CalendarView');
const { Panel } = await import('@/app/calendar/page');

const R1 = { id: 'r1', name: 'T1' };
const R2 = { id: 'r2', name: 'T2' };

type Action = (s: CalendarState, f: FormData) => Promise<CalendarState>;
const action = (...results: CalendarState[]) => {
  const fn = vi.fn<Action>();
  for (const r of results) fn.mockResolvedValueOnce(r);
  return fn;
};

beforeEach(() => {
  state.refresh.mockReset();
  state.subscribed.mockReset();
  state.removed.mockReset();
  state.loaded.mockReset();
  state.handler = null;
});

describe('calendar forms', () => {
  it('ActionButton runs its action and shows a refusal', async () => {
    const run = action({ error: 'Nope' });
    render(<ActionButton action={run} label={c.markArrived} />);
    fireEvent.click(screen.getByRole('button', { name: c.markArrived }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Nope');
    expect(run).toHaveBeenCalled();
  });

  it('StaffBookingForm sends the day and fields, and shows the outcome', async () => {
    const run = action({ ok: c.done.booked }, { error: c.errors.unavailable });
    render(<StaffBookingForm action={run} day="2026-12-10" resources={[R1, R2]} />);
    const form = screen.getByRole('form', { name: c.newBooking });
    fireEvent.change(within(form).getByLabelText(c.resource), { target: { value: 'r2' } });
    fireEvent.change(within(form).getByLabelText(c.start), { target: { value: '19:00' } });
    fireEvent.change(within(form).getByLabelText(c.guestName), { target: { value: 'Caller' } });
    fireEvent.click(within(form).getByRole('button', { name: c.book }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', c.done.booked);
    const sent = run.mock.calls[0]![1];
    expect(Object.fromEntries(sent)).toMatchObject({
      day: '2026-12-10',
      resource: 'r2',
      time: '19:00',
      minutes: '90',
      party: '2',
      guest_name: 'Caller',
    });
    fireEvent.change(within(form).getByLabelText(c.start), { target: { value: '19:00' } });
    fireEvent.click(within(form).getByRole('button', { name: c.book }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', c.errors.unavailable);
  });

  it('BlockForm lists overlapping bookings, then sends the same block with cancel', async () => {
    const overlaps = [
      {
        id: 'b1',
        resource_id: 'r1',
        starts_at: '2026-12-12T18:00:00Z',
        ends_at: '2026-12-12T19:30:00Z',
        party_size: 4,
      },
    ];
    const values = {
      day: '2026-12-12',
      resources: ['r1', 'r2'],
      from: '18:00',
      to: '23:00',
      reason: 'private_event',
      note: '',
    };
    const run = action({ overlaps, values }, { ok: fill(c.done.blockedCancelled, { count: '1' }) });
    render(<BlockForm action={run} day="2026-12-12" resources={[R1, R2]} />);
    const form = screen.getByRole('form', { name: c.newBlock });
    fireEvent.click(within(form).getByLabelText('T1'));
    fireEvent.click(within(form).getByLabelText('T2'));
    fireEvent.change(within(form).getByLabelText(c.from), { target: { value: '18:00' } });
    fireEvent.change(within(form).getByLabelText(c.to), { target: { value: '23:00' } });
    fireEvent.change(within(form).getByLabelText(c.reason), { target: { value: 'private_event' } });
    fireEvent.click(within(form).getByRole('button', { name: c.blockSubmit }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      fill(c.overlaps, { count: '1' }),
    );
    expect(screen.getByText(/T1 · 19:00–20:30 · 4 pers\./)).toBeDefined();
    expect(Object.fromEntries(run.mock.calls[0]![1])).not.toHaveProperty('cancel');
    fireEvent.click(screen.getByRole('button', { name: c.confirmBlock }));
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      fill(c.done.blockedCancelled, { count: '1' }),
    );
    const again = run.mock.calls[1]![1];
    expect(again.getAll('resources')).toEqual(['r1', 'r2']);
    expect(again.get('cancel')).toBe('on');
    expect(again.get('from')).toBe('18:00');
  });

  it('ActionButton on a tablet asks for the PIN before running', async () => {
    const run = action({ error: bo.device.pinWrong });
    render(<ActionButton action={run} label={c.markArrived} pin />);
    fireEvent.click(screen.getByRole('button', { name: c.markArrived }));
    const confirm = screen.getByRole('form', { name: c.markArrived });
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: bo.device.cancel }));
    expect(screen.queryByRole('form', { name: c.markArrived })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: c.markArrived }));
    fireEvent.change(screen.getByLabelText(bo.device.confirmPin), { target: { value: '000001' } });
    fireEvent.click(screen.getByRole('button', { name: bo.device.confirm }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', bo.device.pinWrong);
    expect(run.mock.calls[0]![1].get('pin')).toBe('000001');
  });

  it('StaffBookingForm on a tablet sends the PIN and keeps the fields after a refusal', async () => {
    const run = action({ error: bo.device.pinWrong }, { ok: c.done.booked });
    render(<StaffBookingForm action={run} day="2026-12-10" resources={[R1, R2]} pin />);
    const form = () => screen.getByRole('form', { name: c.newBooking });
    fireEvent.change(within(form()).getByLabelText(c.resource), { target: { value: 'r2' } });
    fireEvent.change(within(form()).getByLabelText(c.start), { target: { value: '19:00' } });
    fireEvent.change(within(form()).getByLabelText(c.guestName), { target: { value: 'Caller' } });
    fireEvent.change(within(form()).getByLabelText(bo.device.confirmPin), {
      target: { value: '000001' },
    });
    fireEvent.click(within(form()).getByRole('button', { name: c.book }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', bo.device.pinWrong);
    expect(run.mock.calls[0]![1].get('pin')).toBe('000001');
    // Everything but the PIN is still there, the lane too.
    expect((within(form()).getByLabelText(c.resource) as HTMLSelectElement).value).toBe('r2');
    expect((within(form()).getByLabelText(c.start) as HTMLInputElement).value).toBe('19:00');
    expect((within(form()).getByLabelText(c.guestName) as HTMLInputElement).value).toBe('Caller');
    expect((within(form()).getByLabelText(bo.device.confirmPin) as HTMLInputElement).value).toBe(
      '',
    );
  });

  it('BlockForm on a tablet asks for the PIN, also to confirm over bookings', async () => {
    const values = {
      day: '2026-12-12',
      resources: ['r1'],
      from: '18:00',
      to: '19:00',
      reason: 'other',
      note: '',
    };
    const run = action({ overlaps: [], values });
    render(<BlockForm action={run} day="2026-12-12" resources={[R1]} pin />);
    expect(screen.getByLabelText(bo.device.confirmPin)).toBeDefined();
    fireEvent.change(screen.getByLabelText(c.from), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText(c.to), { target: { value: '19:00' } });
    fireEvent.change(screen.getByLabelText(bo.device.confirmPin), { target: { value: '482915' } });
    fireEvent.click(screen.getByRole('button', { name: c.blockSubmit }));
    expect(await screen.findByRole('button', { name: c.confirmBlock })).toBeDefined();
    expect(screen.getByLabelText(bo.device.confirmPin)).toBeDefined();
  });

  it('BlockForm lets staff keep the bookings and start again', async () => {
    const run = action({
      overlaps: [],
      values: {
        day: '2026-12-12',
        resources: ['r1'],
        from: '18:00',
        to: '19:00',
        reason: 'other',
        note: '',
      },
    });
    render(<BlockForm action={run} day="2026-12-12" resources={[R1]} />);
    fireEvent.change(screen.getByLabelText(c.from), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText(c.to), { target: { value: '19:00' } });
    fireEvent.click(screen.getByRole('button', { name: c.blockSubmit }));
    fireEvent.click(await screen.findByRole('button', { name: c.keepBookings }));
    expect(screen.getByRole('button', { name: c.blockSubmit })).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('LiveRefresh', () => {
  it('reloads once after a burst of change signals, and unsubscribes', async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<LiveRefresh url="http://db.test" publishableKey="pk" />);
      expect(state.subscribed).toHaveBeenCalled();
      // The live mark appears only once the channel is subscribed.
      expect(screen.queryByText(`● ${c.live}`)).toBeNull();
      act(() => state.status!('SUBSCRIBED'));
      expect(screen.getByText(`● ${c.live}`)).toBeDefined();
      act(() => {
        state.handler!();
        state.handler!();
      });
      expect(state.refresh).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(REFRESH_DELAY_MS));
      expect(state.refresh).toHaveBeenCalledTimes(1);
      unmount();
      expect(state.removed).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

const data = (over: Partial<CalendarData> = {}): CalendarData => ({
  days: ['2026-12-10'],
  resources: [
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
  ],
  bookings: [
    {
      id: 'b1',
      resource_id: 'r1',
      starts_at: '2026-12-10T18:00:00Z',
      ends_at: '2026-12-10T19:30:00Z',
      party_size: 4,
      note: 'Birthday',
      status: 'confirmed',
      who: 'Pia Muster',
      guest: false,
      phone: '+41 79 1',
      noShowCandidate: true,
    },
    {
      id: 'b2',
      resource_id: 'r1',
      starts_at: '2026-12-10T20:00:00Z',
      ends_at: '2026-12-10T21:00:00Z',
      party_size: 2,
      note: null,
      status: 'arrived',
      who: 'Caller',
      guest: true,
      phone: null,
      noShowCandidate: false,
    },
  ],
  blocks: [
    {
      id: 'k1',
      resource_id: 'r2',
      starts_at: '2026-12-10T17:00:00Z',
      ends_at: '2026-12-10T22:00:00Z',
      reason: 'maintenance',
      note: 'Board',
    },
  ],
  ...over,
});

describe('CalendarView', () => {
  it('day view: resources as columns, bookings with actions, blocks and the forms', async () => {
    state.data = data();
    render(await CalendarView({ view: 'day', day: '2026-12-10' }));
    expect(state.loaded).toHaveBeenCalledWith('2026-12-10', 1);
    expect(screen.getByRole('columnheader', { name: 'T1' })).toBeDefined();
    expect(
      screen.getByRole('columnheader', { name: new RegExp(`^T2.*${c.inactive}`) }),
    ).toBeDefined();
    const late = within(screen.getByTestId('booking-b1'));
    expect(late.getByText('Pia Muster')).toBeDefined();
    expect(late.getByText(c.noShowCandidate)).toBeDefined();
    expect(late.getByText(/4 pers\. · \+41 79 1 · Birthday/)).toBeDefined();
    for (const name of [c.markArrived, c.markNoShow, c.cancel]) {
      expect(late.getByRole('button', { name })).toBeDefined();
    }
    const arrived = within(screen.getByTestId('booking-b2'));
    expect(arrived.getByText(`(${c.guest})`)).toBeDefined();
    expect(arrived.getByText(c.status.arrived)).toBeDefined();
    expect(arrived.queryByRole('button')).toBeNull();
    const blocked = within(screen.getByTestId('block-k1'));
    expect(
      blocked.getByText(
        `${fill(c.blocked, { from: '18:00', to: '23:00' })} · ${c.reasons.maintenance}`,
      ),
    ).toBeDefined();
    expect(blocked.getByRole('button', { name: c.removeBlock })).toBeDefined();
    expect(screen.getByRole('form', { name: c.newBooking })).toBeDefined();
    // Only active resources can be booked or blocked.
    expect(
      within(screen.getByRole('form', { name: c.newBlock })).queryByLabelText('T2'),
    ).toBeNull();
    expect(screen.getByRole('link', { name: `← ${c.previous}` }).getAttribute('href')).toBe(
      '/calendar?view=day&day=2026-12-09',
    );
    act(() => state.status!('SUBSCRIBED'));
    expect(screen.getByText(`● ${c.live}`)).toBeDefined();
  });

  it('week view: days as rows linking to the day, without actions or forms', async () => {
    state.data = data({
      days: [
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
      ],
    });
    render(await CalendarView({ view: 'week', day: '2026-12-10' }));
    expect(state.loaded).toHaveBeenCalledWith('2026-12-07', 7);
    expect(screen.getAllByRole('row')).toHaveLength(8);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.getByRole('link', { name: `${c.next} →` }).getAttribute('href')).toBe(
      '/calendar?view=week&day=2026-12-17',
    );
  });

  it('says when there is nothing to show', async () => {
    state.data = data({ resources: [], bookings: [], blocks: [] });
    render(await CalendarView({ view: 'day', day: '2026-12-10' }));
    expect(screen.getByText(c.nothing)).toBeDefined();
  });
});

describe('calendar page', () => {
  it('reads the view and day from the address, with safe defaults', async () => {
    state.data = data();
    render(await Panel({ searchParams: Promise.resolve({ view: 'week', day: '2026-12-10' }) }));
    await waitFor(() => expect(state.loaded).toHaveBeenCalledWith('2026-12-07', 7));
    state.loaded.mockReset();
    render(await Panel({ searchParams: Promise.resolve({ view: 'month', day: 'x' }) }));
    expect(state.loaded).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 1);
  });
});
