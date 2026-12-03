import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, Redirect, redirectMock, type FakeSupabase } from '@/test/fakes';

const state = vi.hoisted(() => ({ supabase: null as unknown }));
vi.mock('next/navigation', () => ({ redirect: (p: string) => redirectMock(p) }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));

const { getAccess, requireAdmin, requireStaff, requireStep } = await import('./access');

let sb: FakeSupabase;
const claims = (c: Record<string, unknown> | null) =>
  sb.auth.getClaims.mockResolvedValue({ data: c && { claims: c }, error: null });
const staff = { sub: 'u1', email: 's@x.test', app_role: 'staff', app_status: 'active' };

beforeEach(() => {
  sb = fakeSupabase();
  state.supabase = sb;
});

const redirectOf = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof Redirect ? e.path : e),
  );

describe('getAccess', () => {
  it('is signed out without verified claims', async () => {
    claims(null);
    expect(await getAccess()).toEqual({ status: 'signedOut' });
  });
  it('asks for factors only below aal2', async () => {
    claims({ ...staff, aal: 'aal1' });
    sb.auth.mfa.listFactors.mockResolvedValueOnce({
      data: { all: [], totp: [{ id: 'f' }] },
      error: null,
    });
    expect(await getAccess()).toEqual({ status: 'challenge', userId: 'u1' });
    claims({ ...staff, aal: 'aal1' });
    sb.auth.mfa.listFactors.mockResolvedValueOnce({ data: null, error: null });
    expect(await getAccess()).toEqual({ status: 'enroll', userId: 'u1' });
    sb.auth.mfa.listFactors.mockClear();
    claims({ ...staff, aal: 'aal2' });
    expect((await getAccess()).status).toBe('ready');
    expect(sb.auth.mfa.listFactors).not.toHaveBeenCalled();
  });
});

describe('guards', () => {
  it('requireStaff sends unfinished sessions to their step', async () => {
    claims(null);
    expect(await redirectOf(requireStaff())).toBe('/login');
    claims({ ...staff, app_role: 'player', aal: 'aal2' });
    expect(await redirectOf(requireStaff())).toBe('/no-access');
  });
  it('requireAdmin sends staff home and lets admins in', async () => {
    claims({ ...staff, aal: 'aal2' });
    expect(await redirectOf(requireAdmin())).toBe('/');
    claims({ ...staff, app_role: 'admin', aal: 'aal2' });
    expect(await requireAdmin()).toMatchObject({ role: 'admin' });
  });
  it('requireStep lets only the listed steps through', async () => {
    claims({ ...staff, aal: 'aal2' });
    expect(await redirectOf(requireStep(['enroll', 'challenge']))).toBe('/');
    expect(await requireStep(['ready'])).toMatchObject({ status: 'ready' });
  });
});
