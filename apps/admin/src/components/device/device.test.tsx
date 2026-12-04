import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PairState, UnlockState } from '@/lib/device/actions';
import { bo, fill } from '@/lib/text';

const state = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: state.refresh }) }));
vi.mock('@/lib/device/actions', () => ({
  unlockDevice: vi.fn(),
  lockDevice: vi.fn(),
  keepUnlocked: vi.fn(),
}));

const { DeviceScreen } = await import('./DeviceScreen');
const { PairDevice } = await import('./PairDevice');
const { LockScreen } = await import('./LockScreen');
const { IdleLock, IDLE_MS } = await import('./IdleLock');

const CODE = 'ab'.repeat(32);
const SAM = { id: '11111111-1111-1111-1111-111111111111', name: 'Sam R.' };
const ready = { status: 'ready' as const, device: { id: 'd1', name: 'Bar tablet' } };

describe('DeviceScreen', () => {
  it('locked: the tablet name and the staff who can unlock it', () => {
    render(<DeviceScreen session={{ ...ready, staff: [SAM], unlocked: null }} />);
    expect(screen.getByRole('heading').textContent).toBe(bo.device.locked);
    expect(screen.getByText('Bar tablet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sam R.' })).toBeTruthy();
  });
  it('says when nobody has set a PIN yet', () => {
    render(<DeviceScreen session={{ ...ready, staff: [], unlocked: null }} />);
    expect(screen.getByText(bo.device.noStaff)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('unlocked: who unlocked it, the scan link and the lock button', () => {
    render(<DeviceScreen session={{ ...ready, staff: [SAM], unlocked: SAM }} />);
    expect(screen.getByText(fill(bo.device.unlockedAs, { name: 'Sam R.' }))).toBeTruthy();
    expect(screen.getByRole('link', { name: bo.device.scan }).getAttribute('href')).toBe(
      '/device/scan',
    );
    expect(screen.getByRole('button', { name: bo.device.lock })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: bo.device.locked })).toBeNull();
  });
  it('only explains why a tablet is refused', () => {
    const cases = [
      ['not_enrolled', bo.device.notEnrolled],
      ['revoked', bo.device.revoked],
      ['suspended', bo.device.suspended],
      ['unavailable', bo.device.unavailable],
    ] as const;
    for (const [status, text] of cases) {
      const { unmount } = render(<DeviceScreen session={{ status }} />);
      expect(screen.getByRole('alert').textContent).toBe(text);
      expect(screen.queryByRole('heading')).toBeNull();
      unmount();
    }
  });
});

describe('LockScreen', () => {
  beforeEach(() => state.refresh.mockReset());
  const pinLabel = fill(bo.device.pinFor, { name: 'Sam R.' });
  const enter = async (pin: string) => {
    fireEvent.change(screen.getByLabelText(pinLabel, { selector: 'input' }), {
      target: { value: pin },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: bo.device.unlock })));
  };

  it('asks for the PIN of the chosen member, then refreshes once unlocked', async () => {
    const action = vi
      .fn<(s: UnlockState, f: FormData) => Promise<UnlockState>>()
      .mockResolvedValueOnce({ error: bo.device.pinWrong })
      .mockResolvedValueOnce({ unlocked: true });
    render(<LockScreen staff={[SAM]} action={action} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sam R.' }));
    const input = screen.getByLabelText(pinLabel, { selector: 'input' });
    expect(input.getAttribute('type')).toBe('password');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    await enter('000001');
    expect(screen.getByRole('alert').textContent).toBe(bo.device.pinWrong);
    expect(Object.fromEntries(action.mock.calls[0]![1])).toEqual({
      staff: SAM.id,
      pin: '000001',
    });
    expect(state.refresh).not.toHaveBeenCalled();
    await enter('482915');
    expect(state.refresh).toHaveBeenCalled();
  });
  it('goes back to the names', () => {
    render(<LockScreen staff={[SAM]} action={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sam R.' }));
    fireEvent.click(screen.getByRole('button', { name: bo.device.otherName }));
    expect(screen.getByRole('list', { name: bo.device.pickName })).toBeTruthy();
  });
});

describe('IdleLock', () => {
  const assign = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('location', { ...window.location, assign });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    assign.mockReset();
  });
  const setup = (unlocked = true) => {
    const lock = vi.fn(async () => undefined);
    const keepAlive = vi.fn(async () => ({ unlocked }));
    render(
      <IdleLock lock={lock} keepAlive={keepAlive}>
        <p>card</p>
      </IdleLock>,
    );
    return { lock, keepAlive };
  };

  it('hides the data and locks after 60 seconds without activity', async () => {
    const { lock } = setup();
    await act(async () => vi.advanceTimersByTime(IDLE_MS - 1000));
    expect(screen.getByText('card')).toBeTruthy();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(screen.queryByText('card')).toBeNull();
    expect(lock).toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/device');
  });
  it('activity keeps it open, and extends the server window now and then', async () => {
    const { lock, keepAlive } = setup();
    await act(async () => vi.advanceTimersByTime(50_000));
    fireEvent.pointerDown(window);
    await act(async () => vi.advanceTimersByTime(50_000));
    expect(screen.getByText('card')).toBeTruthy();
    expect(keepAlive).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window); // 50 s after the last extension: extend again
    fireEvent.keyDown(window); // right after: no need
    expect(keepAlive).toHaveBeenCalledTimes(2);
    expect(lock).not.toHaveBeenCalled();
  });
  it('locks when the server window has already closed', async () => {
    const { lock } = setup(false);
    await act(async () => vi.advanceTimersByTime(30_000));
    await act(async () => {
      fireEvent.touchStart(window);
    });
    expect(screen.queryByText('card')).toBeNull();
    expect(lock).toHaveBeenCalled();
  });
});

describe('PairDevice', () => {
  const replace = vi.fn();
  afterEach(() => {
    vi.unstubAllGlobals();
    replace.mockReset();
  });
  const open = async (hash: string, action: (code: string) => Promise<PairState>) => {
    window.history.replaceState(null, '', `/device/pair${hash}`);
    vi.stubGlobal('location', { ...window.location, replace, hash, pathname: '/device/pair' });
    await act(async () => {
      render(<PairDevice action={action} />);
    });
  };

  it('pairs with the code after "#", removes it, then opens the tablet screen', async () => {
    const action = vi.fn(async () => ({ paired: true as const }));
    await open(`#code=${CODE}`, action);
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith(CODE);
    expect(replace).toHaveBeenCalledWith('/device');
  });
  it('shows why pairing failed', async () => {
    await open('', async () => ({ error: bo.device.pairingFailed }));
    expect(screen.getByRole('alert').textContent).toBe(bo.device.pairingFailed);
    expect(replace).not.toHaveBeenCalled();
  });
  it('says when the server cannot be reached', async () => {
    await open(`#code=${CODE}`, async () => {
      throw new Error('offline');
    });
    expect(screen.getByRole('alert').textContent).toBe(bo.device.unavailable);
  });
  it('shows progress while pairing', async () => {
    await open(`#code=${CODE}`, () => new Promise<PairState>(() => {}));
    expect(screen.getByRole('status').textContent).toBe(bo.device.pairing);
  });
});
