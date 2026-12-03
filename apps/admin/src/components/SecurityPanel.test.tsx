import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';

const state = vi.hoisted(() => ({
  factors: [] as { id: string; name: string; createdAt: string }[],
  fresh: false,
}));
vi.mock('@/lib/auth/access', () => ({ myFactors: async () => state.factors }));
vi.mock('@/lib/auth/code-check', () => ({ isRecentlyAuthenticated: async () => state.fresh }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }));
vi.mock('@/lib/auth/security-actions', () => ({
  beginBackupEnrollment: vi.fn(),
  removeFactor: vi.fn(),
  verifyBackupCode: vi.fn(),
}));
const { SecurityPanel } = await import('./SecurityPanel');

const phone = { id: 'f1', name: 'Phone', createdAt: '2026-12-01T10:00:00Z' };
const tablet = { id: 'f2', name: 'Tablet', createdAt: '2026-12-02T10:00:00Z' };

beforeEach(() => {
  state.factors = [phone];
  state.fresh = false;
});

describe('SecurityPanel', () => {
  it('asks a stale session to confirm first, without remove buttons', async () => {
    state.factors = [phone, tablet];
    render(await SecurityPanel({}));
    expect(screen.getByText('Phone')).toBeDefined();
    expect(screen.getByRole('link', { name: bo.security.confirm }).getAttribute('href')).toBe(
      '/reauth?next=/security',
    );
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
});
