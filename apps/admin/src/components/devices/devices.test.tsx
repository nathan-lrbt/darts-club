import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import type { EnrollState, RegisterState } from '@/lib/devices/actions';
import { fakeSupabase } from '@/test/fakes';
import { AddDisplayForm } from './AddDisplayForm';
import { AddStaffDeviceForm } from './AddStaffDeviceForm';

const state = vi.hoisted(() => ({ supabase: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/devices/actions', () => ({
  registerDisplay: vi.fn(),
  revokeDisplay: vi.fn(),
  enrollStaffDevice: vi.fn(),
  revokeStaffDevice: vi.fn(),
  reactivateStaffDevice: vi.fn(),
}));

const { DisplayDevices } = await import('./DisplayDevices');
const { StaffDevices } = await import('./StaffDevices');

const KEY = 'ab'.repeat(32);

describe('AddDisplayForm', () => {
  const submit = async (action: (s: RegisterState, f: FormData) => Promise<RegisterState>) => {
    render(<AddDisplayForm action={action} />);
    fireEvent.change(screen.getByLabelText(bo.devices.name), { target: { value: 'Bar' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: bo.devices.add })));
  };

  it('shows the pairing QR code, link and key once the screen is added', async () => {
    const action = vi.fn(async (_s: RegisterState, f: FormData) => ({
      created: { name: String(f.get('name')), key: KEY },
    }));
    await submit(action);
    const link = `${window.location.origin}/display/checkin#key=${KEY}`;
    expect(screen.getByRole('status').textContent).toBe(fill(bo.devices.created, { name: 'Bar' }));
    const pairing = screen.getByRole('region', { name: bo.devices.link });
    expect(within(pairing).getByRole('link', { name: link }).getAttribute('href')).toBe(link);
    expect(within(pairing).getByText(KEY)).toBeTruthy();
    expect(pairing.querySelector('svg')).not.toBeNull();
  });

  it('shows an error, with a way to confirm identity when needed', async () => {
    await submit(async () => ({ error: bo.devices.needReauth, needReauth: true }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(bo.devices.needReauth);
    expect(within(alert).getByRole('link').getAttribute('href')).toBe('/reauth?next=/devices');
    expect(screen.queryByRole('region', { name: bo.devices.link })).toBeNull();
  });

  it('shows a plain error otherwise', async () => {
    await submit(async () => ({ error: bo.devices.error }));
    expect(screen.getByRole('alert').textContent).toBe(`${bo.devices.error} `);
  });
});

describe('DisplayDevices', () => {
  const ACTIVE = {
    id: 'a1',
    name: 'Bar screen',
    created_at: '2026-12-01T10:00:00Z',
    last_seen_at: '2026-12-03T20:30:00Z',
    revoked_at: null,
  };
  const NEW = { ...ACTIVE, id: 'a2', name: 'New screen', last_seen_at: null };
  const OLD = { ...ACTIVE, id: 'a3', name: 'Old screen', revoked_at: '2026-12-02T09:00:00Z' };

  let fresh: boolean;
  let rows: unknown[] | null;
  beforeEach(() => {
    fresh = true;
    rows = [ACTIVE, NEW, OLD];
    const sb = fakeSupabase();
    sb.rpc.mockImplementation(async () => ({
      data: { fresh_until: fresh ? '2099-01-01T00:00:00Z' : null },
      error: null,
    }));
    const order = vi.fn(async () => ({ data: rows, error: null }));
    state.supabase = { ...sb, from: vi.fn(() => ({ select: vi.fn(() => ({ order })) })) };
  });
  const show = async (done?: string) => render(await DisplayDevices({ done }));

  it('lists screens with their state, revoke buttons and the add form', async () => {
    await show();
    const item = (name: string) => screen.getByRole('listitem', { name });
    expect(item('Bar screen').textContent).toContain('vu le');
    expect(item('New screen').textContent).toContain(bo.devices.neverSeen);
    expect(item('Old screen').textContent).toContain('révoqué le');
    expect(
      within(item('Bar screen')).getByRole('button', { name: bo.devices.revoke }),
    ).toBeTruthy();
    expect(within(item('Old screen')).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', { name: bo.devices.add })).toBeTruthy();
  });

  it('asks to confirm identity before any change', async () => {
    fresh = false;
    await show();
    expect(screen.queryByRole('button', { name: bo.devices.revoke })).toBeNull();
    expect(screen.queryByRole('button', { name: bo.devices.add })).toBeNull();
    expect(screen.getByRole('link', { name: bo.security.confirm }).getAttribute('href')).toBe(
      '/reauth?next=/devices',
    );
  });

  it('says when there is no screen, and reports the last action', async () => {
    rows = null;
    await show('revoked');
    expect(screen.getByText(bo.devices.none)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(bo.devices.revoked);
  });

  it('reports a failed action and ignores unknown ones', async () => {
    const { unmount } = await show('error');
    expect(screen.getByRole('alert').textContent).toBe(bo.devices.error);
    unmount();
    await show('whatever');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('AddStaffDeviceForm', () => {
  const submit = async (action: (s: EnrollState, f: FormData) => Promise<EnrollState>) => {
    render(<AddStaffDeviceForm action={action} />);
    fireEvent.change(screen.getByLabelText(bo.devices.staffName), { target: { value: 'Bar' } });
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: bo.devices.staffAdd })),
    );
  };

  it('shows the single-use pairing link and QR code, never a secret', async () => {
    await submit(async (_s, f) => ({
      created: { name: String(f.get('name')), code: KEY, expiresAt: '2026-12-05T17:15:00Z' },
    }));
    const link = `${window.location.origin}/device/pair#code=${KEY}`;
    expect(screen.getByRole('status').textContent).toBe(
      fill(bo.devices.staffCreated, { name: 'Bar', time: '18:15' }),
    );
    const pairing = screen.getByRole('region', { name: bo.devices.link });
    expect(within(pairing).getByRole('link', { name: link }).getAttribute('href')).toBe(link);
    expect(pairing.querySelector('svg')).not.toBeNull();
    expect(within(pairing).getByText(bo.devices.staffLinkOnce)).toBeTruthy();
  });

  it('shows errors, with a way to confirm identity when needed', async () => {
    await submit(async () => ({ error: bo.devices.staffNeedReauth, needReauth: true }));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByRole('link').getAttribute('href')).toBe('/reauth?next=/devices');
    expect(screen.queryByRole('region', { name: bo.devices.link })).toBeNull();
  });
});

describe('StaffDevices', () => {
  const base = {
    created_at: '2026-12-01T10:00:00Z',
    paired_at: '2026-12-01T10:05:00Z',
    pairing_expires_at: null,
    last_seen_at: '2026-12-03T20:30:00Z',
    suspended_at: null,
    revoked_at: null,
  };
  const BAR = { ...base, id: 't1', name: 'Bar tablet' };
  const QUIET = { ...base, id: 't2', name: 'Quiet tablet', last_seen_at: null };
  const WAITING = {
    ...base,
    id: 't3',
    name: 'New tablet',
    paired_at: null,
    last_seen_at: null,
    pairing_expires_at: '2099-01-01T10:15:00Z',
  };
  const EXPIRED = {
    ...WAITING,
    id: 't4',
    name: 'Late tablet',
    pairing_expires_at: '2020-01-01T00:00:00Z',
  };
  const SUSPENDED = {
    ...base,
    id: 't5',
    name: 'Locked tablet',
    suspended_at: '2026-12-04T21:00:00Z',
  };
  const REVOKED = { ...base, id: 't6', name: 'Old tablet', revoked_at: '2026-12-02T09:00:00Z' };

  let fresh: boolean;
  let rows: unknown[] | null;
  beforeEach(() => {
    fresh = true;
    rows = [BAR, QUIET, WAITING, EXPIRED, SUSPENDED, REVOKED];
    const sb = fakeSupabase();
    sb.rpc.mockImplementation(async (name: string) => ({
      data:
        name === 'admin_staff_devices'
          ? rows
          : { fresh_until: fresh ? '2099-01-01T00:00:00Z' : null },
      error: null,
    }));
    state.supabase = sb;
  });
  const show = async (done?: string) => render(await StaffDevices({ done }));
  const item = (name: string) => screen.getByRole('listitem', { name });

  it('lists tablets with their state and the right actions', async () => {
    await show();
    expect(item('Bar tablet').textContent).toContain('associée le');
    expect(item('Bar tablet').textContent).toContain('vu le');
    expect(item('Quiet tablet').textContent).toContain(bo.devices.neverSeen);
    expect(item('New tablet').textContent).toContain("en attente d'association jusqu'à");
    expect(item('Late tablet').textContent).toContain(bo.devices.pairingExpired);
    expect(item('Locked tablet').textContent).toContain('suspendue le');
    expect(item('Old tablet').textContent).toContain('révoquée le');
    expect(
      within(item('Locked tablet')).getByRole('button', { name: bo.devices.reactivate }),
    ).toBeTruthy();
    expect(
      within(item('Bar tablet')).queryByRole('button', { name: bo.devices.reactivate }),
    ).toBeNull();
    expect(
      within(item('Bar tablet')).getByRole('button', { name: bo.devices.revoke }),
    ).toBeTruthy();
    expect(within(item('Old tablet')).queryByRole('button')).toBeNull();
    expect(screen.getByRole('button', { name: bo.devices.staffAdd })).toBeTruthy();
  });

  it('asks to confirm identity before any change', async () => {
    fresh = false;
    await show();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(new RegExp(bo.devices.staffNeedReauth))).toBeTruthy();
  });

  it('says when there is no tablet, and reports the last action', async () => {
    rows = null;
    const { unmount } = await show('staffRevoked');
    expect(screen.getByText(bo.devices.staffNone)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(bo.devices.staffRevoked);
    unmount();
    await show('reactivated');
    expect(screen.getByRole('status').textContent).toBe(bo.devices.reactivated);
    await show('error');
    expect(screen.getByRole('alert').textContent).toBe(bo.devices.error);
  });
});
