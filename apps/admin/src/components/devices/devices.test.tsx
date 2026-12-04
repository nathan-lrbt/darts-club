import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo, fill } from '@/lib/text';
import type { RegisterState } from '@/lib/devices/actions';
import { fakeSupabase } from '@/test/fakes';
import { AddDisplayForm } from './AddDisplayForm';

const state = vi.hoisted(() => ({ supabase: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/devices/actions', () => ({ registerDisplay: vi.fn(), revokeDisplay: vi.fn() }));

const { DisplayDevices } = await import('./DisplayDevices');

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
