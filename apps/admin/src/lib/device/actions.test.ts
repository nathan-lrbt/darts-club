import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';
import { fakeCookies } from '@/test/fakes';

const state = vi.hoisted(() => ({
  cookies: null as unknown as ReturnType<typeof import('@/test/fakes').fakeCookies>,
  deviceRpc: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => state.cookies }));
vi.mock('./rpc', () => ({ deviceRpc: state.deviceRpc }));

const { pairDevice } = await import('./actions');

const CODE = 'ab'.repeat(32);
const SECRET = 'cd'.repeat(32);

beforeEach(() => {
  state.cookies = fakeCookies();
  state.deviceRpc
    .mockReset()
    .mockResolvedValue({ data: { secret: SECRET, name: 'Bar' }, error: null });
});

describe('pairDevice', () => {
  it('stores the secret in an HttpOnly, strict cookie for /device only', async () => {
    expect(await pairDevice(CODE)).toEqual({ paired: true });
    expect(state.deviceRpc).toHaveBeenCalledWith('device_pair', CODE);
    expect(state.cookies.set).toHaveBeenCalledWith('dc_device', SECRET, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/device',
      secure: false,
      maxAge: 31_536_000,
    });
  });
  it('refuses a malformed code without calling the database', async () => {
    expect(await pairDevice('nope')).toEqual({ error: bo.device.pairingFailed });
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('refuses a used or expired code', async () => {
    state.deviceRpc.mockResolvedValue({ data: { error: 'pairing_invalid' }, error: null });
    expect(await pairDevice(CODE)).toEqual({ error: bo.device.pairingFailed });
    state.deviceRpc.mockResolvedValue({ data: { secret: 'bad' }, error: null });
    expect(await pairDevice(CODE)).toEqual({ error: bo.device.pairingFailed });
    expect(state.cookies.set).not.toHaveBeenCalled();
  });
  it('says when the server cannot be reached', async () => {
    state.deviceRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    expect(await pairDevice(CODE)).toEqual({ error: bo.device.unavailable });
  });
  it('marks the cookie Secure in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await pairDevice(CODE);
    expect((state.cookies.set.mock.calls[0] as unknown[])[2]).toMatchObject({ secure: true });
    vi.unstubAllEnvs();
  });
});
