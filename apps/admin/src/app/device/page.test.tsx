import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';

vi.mock('@/lib/device/session', () => ({
  loadDeviceSession: async () => ({ status: 'revoked' }),
}));
vi.mock('@/lib/device/actions', () => ({ pairDevice: vi.fn(() => new Promise(() => {})) }));
vi.mock('next/server', () => ({ connection: async () => undefined }));

const { default: DevicePage, DevicePanel } = await import('./page');
const { default: PairPage, PairPanel } = await import('./pair/page');

describe('staff tablet pages', () => {
  it('shows the tablet state from the database', async () => {
    render(await DevicePanel());
    expect(screen.getByRole('alert').textContent).toBe(bo.device.revoked);
  });
  it('wraps the tablet screen in its own page, without the back-office menu', () => {
    const { container } = render(<DevicePage />);
    expect(container.querySelector('main')).not.toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
  it('pairs from the link, rendered per request', async () => {
    render(await PairPanel());
    expect(screen.getByRole('status').textContent).toBe(bo.device.pairing);
    const { container } = render(<PairPage />);
    expect(container.querySelector('main')).not.toBeNull();
  });
});
