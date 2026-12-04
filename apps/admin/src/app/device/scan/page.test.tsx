import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import { Redirect, redirectMock } from '@/test/fakes';

const state = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({ redirect: redirectMock }));
vi.mock('@/lib/device/session', () => ({ loadDeviceSession: async () => state.session }));
vi.mock('@/lib/device/actions', () => ({
  openDeviceCard: vi.fn(),
  lockDevice: vi.fn(),
  keepUnlocked: vi.fn(),
}));
vi.mock('@/lib/scan/actions', () => ({ openCard: vi.fn(), actOnCard: vi.fn() }));
vi.mock('@/components/scan/QrScanner', () => ({ QrScanner: () => <p>camera</p> }));

const { default: DeviceScanPage, DeviceScanPanel } = await import('./page');

const SAM = { id: 's1', name: 'Sam R.' };
const ready = { status: 'ready', device: { id: 'd1', name: 'Bar' }, staff: [SAM] };

describe('tablet scan page', () => {
  beforeEach(() => {
    state.session = { ...ready, unlocked: SAM };
  });
  it('shows the scanner and who unlocked the tablet', async () => {
    render(await DeviceScanPanel());
    expect(screen.getByText(fill(bo.device.unlockedAs, { name: 'Sam R.' }))).toBeTruthy();
    expect(screen.getByText(bo.device.readOnly)).toBeTruthy();
    expect(screen.getByText('camera')).toBeTruthy();
    expect(screen.getByRole('link', { name: bo.device.home }).getAttribute('href')).toBe('/device');
  });
  it('sends a locked or refused tablet back to its lock screen', async () => {
    for (const session of [{ ...ready, unlocked: null }, { status: 'revoked' }]) {
      state.session = session;
      const err = await DeviceScanPanel().then(
        () => null,
        (e: unknown) => e,
      );
      expect((err as Redirect).path).toBe('/device');
    }
  });
  it('is its own page, without the back-office menu', () => {
    const { container } = render(<DeviceScanPage />);
    expect(container.querySelector('main')).not.toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
