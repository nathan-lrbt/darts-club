import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';
import { fakeSupabase, form, Redirect, redirectMock, type FakeSupabase } from '@/test/fakes';

const state = vi.hoisted(() => ({
  supabase: null as unknown,
  requireAdmin: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/auth/access', () => ({ requireAdmin: () => state.requireAdmin() }));
vi.mock('next/navigation', () => ({ redirect: redirectMock }));
vi.mock('next/cache', () => ({ refresh: () => state.refresh() }));

const { registerDisplay, revokeDisplay } = await import('./actions');

const ID = '0b9f3b0e-8a52-4a4b-9a43-1f6c2c3d4e5f';
const KEY = 'ab'.repeat(32);
let sb: FakeSupabase;
let answers: Record<string, { data?: unknown; error?: { message: string } | null }>;

beforeEach(() => {
  sb = fakeSupabase();
  state.supabase = sb;
  state.requireAdmin.mockReset().mockResolvedValue({ status: 'ready', role: 'admin' });
  state.refresh.mockReset();
  answers = {
    my_reauth_status: { data: { fresh_until: '2099-01-01T00:00:00Z' } },
    admin_register_display_device: { data: { id: ID, device_key: KEY } },
    admin_revoke_display_device: { data: null },
  };
  sb.rpc.mockImplementation(async (name: string) => ({
    data: answers[name]?.data ?? null,
    error: answers[name]?.error ?? null,
  }));
});

const revoke = async (id: string) => {
  try {
    await revokeDisplay(form({ id }));
  } catch (e) {
    if (e instanceof Redirect) return e.path;
    throw e;
  }
  return null;
};

describe('registerDisplay', () => {
  it('registers a named screen and returns its key once', async () => {
    const result = await registerDisplay(undefined, form({ name: '  Bar screen ' }));
    expect(result).toEqual({ created: { name: 'Bar screen', key: KEY } });
    expect(sb.rpc).toHaveBeenCalledWith('admin_register_display_device', { p_name: 'Bar screen' });
    expect(state.refresh).toHaveBeenCalled();
  });

  it('refuses an empty or too long name before calling the database', async () => {
    for (const name of ['', '   ', 'x'.repeat(61)]) {
      expect(await registerDisplay(undefined, form({ name }))).toEqual({
        error: bo.devices.nameInvalid,
      });
    }
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('asks to confirm identity first when the re-authentication is not recent', async () => {
    answers.my_reauth_status = { data: { fresh_until: null } };
    expect(await registerDisplay(undefined, form({ name: 'Bar' }))).toEqual({
      error: bo.devices.needReauth,
      needReauth: true,
    });
    expect(sb.rpc).not.toHaveBeenCalledWith('admin_register_display_device', expect.anything());
  });

  it('maps database refusals', async () => {
    answers.admin_register_display_device = { error: { message: 'reauth_required' } };
    expect(await registerDisplay(undefined, form({ name: 'Bar' }))).toMatchObject({
      needReauth: true,
    });
    answers.admin_register_display_device = { error: { message: 'boom' } };
    expect(await registerDisplay(undefined, form({ name: 'Bar' }))).toEqual({
      error: bo.devices.error,
    });
    expect(state.refresh).not.toHaveBeenCalled();
  });

  it('checks the admin role first', async () => {
    state.requireAdmin.mockRejectedValue(new Redirect('/'));
    await expect(registerDisplay(undefined, form({ name: 'Bar' }))).rejects.toThrow(Redirect);
    expect(sb.rpc).not.toHaveBeenCalled();
  });
});

describe('revokeDisplay', () => {
  it('revokes the screen and reports it', async () => {
    expect(await revoke(ID)).toBe('/devices?done=revoked');
    expect(sb.rpc).toHaveBeenCalledWith('admin_revoke_display_device', { p_id: ID });
  });

  it('sends to re-authentication when it is not recent', async () => {
    answers.my_reauth_status = { data: { fresh_until: null } };
    expect(await revoke(ID)).toBe('/reauth?next=/devices');
    answers.my_reauth_status = { data: { fresh_until: '2099-01-01T00:00:00Z' } };
    answers.admin_revoke_display_device = { error: { message: 'reauth_required' } };
    expect(await revoke(ID)).toBe('/reauth?next=/devices');
  });

  it('reports a bad id or a database error', async () => {
    expect(await revoke('not-an-id')).toBe('/devices?done=error');
    answers.admin_revoke_display_device = { error: { message: 'unknown_device' } };
    expect(await revoke(ID)).toBe('/devices?done=error');
  });
});
