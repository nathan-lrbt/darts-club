import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import { type Redirect, redirectMock } from '@/test/fakes';

const state = vi.hoisted(() => ({ session: null as unknown, view: vi.fn() }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({ redirect: redirectMock }));
vi.mock('@/lib/device/session', () => ({ loadDeviceSession: async () => state.session }));
vi.mock('@/lib/device/actions', () => ({ lockDevice: vi.fn(), keepUnlocked: vi.fn() }));
vi.mock('@/lib/device/calendar', () => ({
  deviceBook: vi.fn(),
  deviceSetBookingStatus: vi.fn(),
  deviceBlockResources: vi.fn(),
  deviceRemoveBlock: vi.fn(),
}));
vi.mock('@/lib/device/calendar-data', () => ({ loadDeviceCalendar: vi.fn() }));
vi.mock('@/components/calendar/CalendarView', () => ({
  CalendarView: (props: Record<string, unknown>) => {
    state.view(props);
    return <p>calendar</p>;
  },
}));

const { default: DeviceCalendarPage, DeviceCalendarPanel } = await import('./page');

const SAM = { id: 's1', name: 'Sam R.' };
const ready = { status: 'ready', device: { id: 'd1', name: 'Bar' }, staff: [SAM] };
const params = (p: Record<string, string>) => Promise.resolve(p);

describe('tablet calendar page', () => {
  beforeEach(() => {
    state.session = { ...ready, unlocked: SAM };
    state.view.mockReset();
  });
  it('shows the calendar in tablet mode, with the PIN, for the unlocked member', async () => {
    render(
      await DeviceCalendarPanel({ searchParams: params({ view: 'week', day: '2031-03-04' }) }),
    );
    expect(screen.getByText(fill(bo.device.unlockedAs, { name: 'Sam R.' }))).toBeTruthy();
    expect(screen.getByText('calendar')).toBeTruthy();
    expect(state.view).toHaveBeenCalledWith(
      expect.objectContaining({
        view: 'week',
        day: '2031-03-04',
        mode: expect.objectContaining({ base: '/device/calendar', pin: true }),
      }),
    );
  });
  it('falls back to the day view of today', async () => {
    render(await DeviceCalendarPanel({ searchParams: params({ day: 'nope' }) }));
    expect(state.view).toHaveBeenCalledWith(
      expect.objectContaining({ view: 'day', day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }),
    );
  });
  it('sends a locked or refused tablet back to its lock screen', async () => {
    for (const session of [{ ...ready, unlocked: null }, { status: 'revoked' }]) {
      state.session = session;
      const err = await DeviceCalendarPanel({ searchParams: params({}) }).then(
        () => null,
        (e: unknown) => e,
      );
      expect((err as Redirect).path).toBe('/device');
    }
  });
  it('is its own page, without the back-office menu', () => {
    const { container } = render(<DeviceCalendarPage searchParams={params({})} />);
    expect(container.querySelector('main')).not.toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
