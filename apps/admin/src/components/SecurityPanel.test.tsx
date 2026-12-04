import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';

const state = vi.hoisted(() => ({
  factors: [] as { id: string; name: string; createdAt: string }[],
  fresh: false,
  pin: null as unknown,
}));
vi.mock('@/lib/auth/access', () => ({ myFactors: async () => state.factors }));
vi.mock('@/lib/auth/code-check', () => ({ isRecentlyAuthenticated: async () => state.fresh }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ rpc: async () => ({ data: state.pin }) }),
}));
vi.mock('@/lib/auth/security-actions', () => ({
  beginBackupEnrollment: vi.fn(),
  removeFactor: vi.fn(),
  setPin: vi.fn(),
  verifyBackupCode: vi.fn(),
}));
const { SecurityPanel } = await import('./SecurityPanel');

const phone = { id: 'f1', name: 'Phone', createdAt: '2026-12-01T10:00:00Z' };
const tablet = { id: 'f2', name: 'Tablet', createdAt: '2026-12-02T10:00:00Z' };

beforeEach(() => {
  state.factors = [phone];
  state.fresh = false;
  state.pin = { has_pin: false, set_at: null, locked_until: null };
});

describe('SecurityPanel', () => {
  it('asks a stale session to confirm first, without remove buttons', async () => {
    state.factors = [phone, tablet];
    render(await SecurityPanel({}));
    expect(screen.getByText('Phone')).toBeDefined();
    const links = screen.getAllByRole('link', { name: bo.security.confirm });
    expect(links).toHaveLength(2); // authenticator apps and PIN
    for (const link of links) expect(link.getAttribute('href')).toBe('/reauth?next=/security');
    expect(screen.queryByRole('button', { name: bo.security.remove })).toBeNull();
  });
  it('after re-authentication: offers a backup app; removal only with two apps', async () => {
    state.fresh = true;
    const { unmount } = render(await SecurityPanel({ done: 'added' }));
    expect(screen.getByRole('status').textContent).toBe(bo.security.added);
    expect(screen.getByRole('button', { name: bo.security.addBackup })).toBeDefined();
    expect(screen.queryByRole('button', { name: bo.security.remove })).toBeNull();
    unmount();
    state.factors = [phone, tablet];
    render(await SecurityPanel({ done: 'unknown' }));
    expect(screen.getAllByRole('button', { name: bo.security.remove })).toHaveLength(2);
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('shows the PIN status, and the PIN form only after re-authentication', async () => {
    const { unmount } = render(await SecurityPanel({}));
    expect(screen.getByText(bo.security.pinNone)).toBeDefined();
    expect(screen.getByText(new RegExp(bo.security.pinNeedReauth))).toBeDefined();
    expect(screen.queryByRole('form', { name: bo.security.pinTitle })).toBeNull();
    unmount();
    state.fresh = true;
    state.pin = {
      has_pin: true,
      set_at: '2026-12-01T10:00:00Z',
      locked_until: '2026-12-05T18:15:00Z',
    };
    render(await SecurityPanel({}));
    expect(screen.getByText(/Code défini le/)).toBeDefined();
    expect(screen.getByRole('alert').textContent).toContain('19:15');
    expect(screen.getByRole('form', { name: bo.security.pinTitle })).toBeDefined();
  });
  it('copes with no PIN status (not staff)', async () => {
    state.pin = null;
    render(await SecurityPanel({}));
    expect(screen.getByText(bo.security.pinNone)).toBeDefined();
  });
});
