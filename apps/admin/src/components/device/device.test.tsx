import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PairState } from '@/lib/device/actions';
import { bo } from '@/lib/text';
import { DeviceScreen } from './DeviceScreen';
import { PairDevice } from './PairDevice';

const CODE = 'ab'.repeat(32);

describe('DeviceScreen', () => {
  it('shows the locked tablet with the names of staff who have a PIN', () => {
    render(
      <DeviceScreen
        session={{
          status: 'ready',
          device: { id: 'd1', name: 'Bar tablet' },
          staff: [{ id: 's1', name: 'Sam R.' }],
        }}
      />,
    );
    expect(screen.getByRole('heading').textContent).toBe(bo.device.locked);
    expect(screen.getByText('Bar tablet')).toBeTruthy();
    expect(screen.getByRole('list', { name: bo.device.pickName }).textContent).toBe('Sam R.');
  });
  it('says when nobody has set a PIN yet', () => {
    render(
      <DeviceScreen session={{ status: 'ready', device: { id: 'd1', name: 'B' }, staff: [] }} />,
    );
    expect(screen.getByText(bo.device.noStaff)).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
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
    expect(window.history.state).toBeNull();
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
  it('shows progress while pairing, and pairs only once', async () => {
    const action = vi.fn(() => new Promise<PairState>(() => {}));
    await open(`#code=${CODE}`, action);
    expect(screen.getByRole('status').textContent).toBe(bo.device.pairing);
    expect(action).toHaveBeenCalledTimes(1);
  });
});
