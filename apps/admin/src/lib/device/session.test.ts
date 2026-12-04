import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCookies } from '@/test/fakes';

const state = vi.hoisted(() => ({
  cookies: null as unknown,
  deviceRpc: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => state.cookies }));
vi.mock('./rpc', () => ({ deviceRpc: state.deviceRpc }));
vi.mock('./signing', () => ({ deviceKey: () => 'k'.repeat(64) }));

const { loadDeviceSession, unlockedCaller } = await import('./session');
const { unlockValue } = await import('./unlock');

const SECRET = 'cd'.repeat(32);
const answer = (data: unknown, error: { message: string } | null = null) =>
  state.deviceRpc.mockResolvedValue({ data, error });

beforeEach(() => {
  state.cookies = fakeCookies({ dc_device: SECRET });
  state.deviceRpc.mockReset();
});

describe('loadDeviceSession', () => {
  it('is not enrolled without a well-formed device cookie', async () => {
    for (const jar of [{}, { dc_device: 'short' }] as Record<string, string>[]) {
      state.cookies = fakeCookies(jar);
      expect(await loadDeviceSession()).toEqual({ status: 'not_enrolled' });
    }
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('returns the device and its staff', async () => {
    answer({ device: { id: 'd1', name: 'Bar' }, staff: [{ id: 's1', name: 'Sam R.' }] });
    expect(await loadDeviceSession()).toEqual({
      status: 'ready',
      device: { id: 'd1', name: 'Bar' },
      staff: [{ id: 's1', name: 'Sam R.' }],
      unlocked: null,
    });
    expect(state.deviceRpc).toHaveBeenCalledWith('device_session', SECRET);
    answer({ device: { id: 'd1', name: 'Bar' } });
    expect(await loadDeviceSession()).toMatchObject({ status: 'ready', staff: [] });
  });
  it('says why the database refused the tablet', async () => {
    const cases: [string, string][] = [
      ['device_unknown', 'not_enrolled'],
      ['device_revoked', 'revoked'],
      ['device_suspended', 'suspended'],
      ['something_else', 'unavailable'],
    ];
    for (const [error, status] of cases) {
      answer({ error });
      expect(await loadDeviceSession()).toEqual({ status });
    }
  });
  it('is unavailable when the call fails or answers nothing useful', async () => {
    answer(null, { message: 'device_unauthorized' });
    expect(await loadDeviceSession()).toEqual({ status: 'unavailable' });
    answer(null);
    expect(await loadDeviceSession()).toEqual({ status: 'unavailable' });
    answer({});
    expect(await loadDeviceSession()).toEqual({ status: 'unavailable' });
  });
});

describe('unlocked tablets', () => {
  const SAM = '11111111-1111-1111-1111-111111111111';
  const OTHER = '22222222-2222-2222-2222-222222222222';
  it('names who unlocked it while the window is open and they are still staff', async () => {
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, SAM) });
    answer({ device: { id: 'd1', name: 'Bar' }, staff: [{ id: SAM, name: 'Sam R.' }] });
    expect(await loadDeviceSession()).toMatchObject({ unlocked: { id: SAM, name: 'Sam R.' } });
    expect(await unlockedCaller()).toEqual({ secret: SECRET, staff: SAM });
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, OTHER) });
    expect(await loadDeviceSession()).toMatchObject({ unlocked: null });
  });
  it('has no caller without a tablet or an open window', async () => {
    state.cookies = fakeCookies({ dc_unlock: unlockValue(SECRET, SAM) });
    expect(await unlockedCaller()).toBeNull();
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: 'u1.forged' });
    expect(await unlockedCaller()).toBeNull();
  });
});
