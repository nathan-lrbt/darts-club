import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  createClient: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: state.createClient }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseEnv: () => ({ url: 'http://db.test', key: 'publishable' }),
}));
vi.mock('./signing', () => ({
  DEVICE_HEADER: 'x-dartclub-device',
  signDeviceCall: (fn: string, credential: string, staff: string | null) =>
    `signed:${fn}:${credential}:${staff ?? ''}`,
}));

const { deviceRpc } = await import('./rpc');

beforeEach(() => {
  state.rpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  state.createClient.mockReset().mockReturnValue({ rpc: state.rpc });
});

describe('deviceRpc', () => {
  it('calls with the public key, no session, and a signed header', async () => {
    expect(await deviceRpc('device_session', 'secret')).toEqual({
      data: { ok: true },
      error: null,
    });
    const [url, key, options] = state.createClient.mock.calls[0]!;
    expect([url, key]).toEqual(['http://db.test', 'publishable']);
    expect(options.auth).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    });
    expect(options.global.headers).toEqual({
      'x-dartclub-device': 'signed:device_session:secret:',
    });
    expect(state.rpc).toHaveBeenCalledWith('device_session', { p_secret: 'secret' });
  });
  it('passes the credential and the signed staff member as function arguments', async () => {
    await deviceRpc('device_pair', 'code', { extra: 1 }, 'staff-1');
    expect(state.createClient.mock.calls[0]![2].global.headers['x-dartclub-device']).toBe(
      'signed:device_pair:code:staff-1',
    );
    expect(state.rpc).toHaveBeenCalledWith('device_pair', {
      extra: 1,
      p_code: 'code',
      p_staff: 'staff-1',
    });
  });
  it('refuses functions outside the allowlist', async () => {
    await expect(deviceRpc('admin_staff_devices' as never, 'secret')).rejects.toThrow(
      'not a device function',
    );
    expect(state.rpc).not.toHaveBeenCalled();
  });
  it('returns errors as plain messages', async () => {
    state.rpc.mockResolvedValue({
      data: null,
      error: { message: 'device_unauthorized', code: 'x' },
    });
    expect(await deviceRpc('device_session', 'secret')).toEqual({
      data: null,
      error: { message: 'device_unauthorized' },
    });
  });
});
