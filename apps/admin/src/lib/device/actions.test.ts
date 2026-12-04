import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';
import { fakeCookies, form } from '@/test/fakes';

const state = vi.hoisted(() => ({
  cookies: null as unknown as ReturnType<typeof import('@/test/fakes').fakeCookies>,
  deviceRpc: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => state.cookies }));
vi.mock('./rpc', () => ({ deviceRpc: state.deviceRpc }));
vi.mock('./signing', () => ({ deviceKey: () => 'k'.repeat(64) }));

const { pairDevice, unlockDevice, lockDevice, keepUnlocked, openDeviceCard, actOnDeviceCard } =
  await import('./actions');
const { unlockValue } = await import('./unlock');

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

const STAFF = '11111111-1111-1111-1111-111111111111';
const TOKEN = `dcp1.${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}.1800000000.${'a'.repeat(43)}`;

describe('unlockDevice', () => {
  beforeEach(() => {
    state.cookies = fakeCookies({ dc_device: SECRET });
    state.deviceRpc.mockResolvedValue({ data: { ok: true }, error: null });
  });
  const pinForm = (pin: string, staff = STAFF) => form({ staff, pin });

  it('checks the PIN, then opens the 60-second window', async () => {
    expect(await unlockDevice(undefined, pinForm('482915'))).toEqual({ unlocked: true });
    expect(state.deviceRpc).toHaveBeenCalledWith(
      'device_unlock',
      SECRET,
      { p_pin: '482915' },
      STAFF,
    );
    expect(state.cookies.set).toHaveBeenCalledWith(
      'dc_unlock',
      expect.stringMatching(new RegExp(`^u1\\.${STAFF}\\.`)),
      expect.objectContaining({ httpOnly: true, path: '/device', maxAge: 60 }),
    );
  });
  it('checks the form first', async () => {
    expect(await unlockDevice(undefined, pinForm('4829'))).toEqual({ error: bo.device.pinFormat });
    expect(await unlockDevice(undefined, pinForm('482915', 'x'))).toEqual({
      error: bo.device.unavailable,
    });
    state.cookies = fakeCookies();
    expect(await unlockDevice(undefined, pinForm('482915'))).toEqual({
      error: bo.device.notEnrolled,
    });
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('explains refusals and never opens the window then', async () => {
    const cases: [string, string][] = [
      ['wrong', bo.device.pinWrong],
      ['locked', bo.device.pinLocked],
      ['no_pin', bo.device.pinNone],
      ['device_suspended', bo.device.suspended],
      ['device_revoked', bo.device.revoked],
      ['device_unknown', bo.device.notEnrolled],
      ['not_staff', bo.device.unavailable],
    ];
    for (const [error, text] of cases) {
      state.deviceRpc.mockResolvedValue({ data: { error }, error: null });
      expect(await unlockDevice(undefined, pinForm('482915'))).toEqual({ error: text });
    }
    state.deviceRpc.mockResolvedValue({ data: null, error: { message: 'device_unauthorized' } });
    expect(await unlockDevice(undefined, pinForm('482915'))).toEqual({
      error: bo.device.unavailable,
    });
    state.deviceRpc.mockResolvedValue({ data: {}, error: null });
    expect(await unlockDevice(undefined, pinForm('482915'))).toEqual({
      error: bo.device.unavailable,
    });
    expect(state.cookies.set).not.toHaveBeenCalled();
  });
});

describe('lockDevice and keepUnlocked', () => {
  it('lock clears the window', async () => {
    state.cookies = fakeCookies({ dc_device: SECRET });
    await lockDevice();
    expect(state.cookies.set).toHaveBeenCalledWith(
      'dc_unlock',
      '',
      expect.objectContaining({ maxAge: 0, path: '/device' }),
    );
  });
  it('keepUnlocked extends an open window only', async () => {
    state.cookies = fakeCookies({ dc_device: SECRET });
    expect(await keepUnlocked()).toEqual({ unlocked: false });
    expect(state.cookies.set).not.toHaveBeenCalled();
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, STAFF) });
    expect(await keepUnlocked()).toEqual({ unlocked: true });
    expect(state.cookies.set).toHaveBeenCalledWith(
      'dc_unlock',
      expect.stringContaining(STAFF),
      expect.anything(),
    );
  });
});

describe('openDeviceCard', () => {
  const CARD = { player: { id: 'p1' }, today_bookings: [] };
  beforeEach(() => {
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, STAFF) });
    state.deviceRpc.mockResolvedValue({ data: { ok: true, ...CARD }, error: null });
  });

  it('opens the card as the member who unlocked the tablet, and extends the window', async () => {
    expect(await openDeviceCard(TOKEN)).toEqual({ ok: true, card: CARD });
    expect(state.deviceRpc).toHaveBeenCalledWith(
      'device_player_card',
      SECRET,
      { p_player_token: TOKEN },
      STAFF,
    );
    expect(state.cookies.set).toHaveBeenCalledWith(
      'dc_unlock',
      expect.any(String),
      expect.anything(),
    );
  });
  it('needs an unlocked tablet', async () => {
    state.cookies = fakeCookies({ dc_device: SECRET });
    expect(await openDeviceCard(TOKEN)).toEqual({
      ok: false,
      error: bo.device.lockedOut,
      rescan: true,
    });
    state.cookies = fakeCookies();
    expect(await openDeviceCard(TOKEN)).toMatchObject({ ok: false, error: bo.device.lockedOut });
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('refuses a bad code before calling the database', async () => {
    expect(await openDeviceCard('nope')).toMatchObject({
      ok: false,
      error: bo.scan.errors.invalid,
    });
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('reports the database answer', async () => {
    state.deviceRpc.mockResolvedValue({ data: { ok: false, error: 'expired' }, error: null });
    expect(await openDeviceCard(TOKEN)).toMatchObject({ ok: false, error: bo.scan.errors.expired });
    state.deviceRpc.mockResolvedValue({
      data: { ok: false, error: 'device_revoked' },
      error: null,
    });
    expect(await openDeviceCard(TOKEN)).toEqual({
      ok: false,
      error: bo.device.revoked,
      rescan: true,
    });
    state.deviceRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    expect(await openDeviceCard(TOKEN)).toMatchObject({ ok: false, error: bo.scan.errors.generic });
  });
});

describe('actOnDeviceCard', () => {
  const VOUCHER = '44444444-4444-4444-4444-444444444444';
  const CARD = { player: { id: 'p1' }, today_bookings: [] };
  beforeEach(() => {
    state.cookies = fakeCookies({ dc_device: SECRET, dc_unlock: unlockValue(SECRET, STAFF) });
    state.deviceRpc.mockImplementation(async (fn: string) =>
      fn === 'device_card_action'
        ? { data: { ok: true, redeemed_at: 'now' }, error: null }
        : { data: { ok: true, ...CARD }, error: null },
    );
  });

  it('acts with the PIN as the member who unlocked the tablet, then reloads the card', async () => {
    expect(await actOnDeviceCard(TOKEN, 'redeem', VOUCHER, '482915')).toEqual({
      ok: true,
      card: CARD,
      notice: bo.scan.card.redeemed,
    });
    expect(state.deviceRpc).toHaveBeenCalledWith(
      'device_card_action',
      SECRET,
      { p_pin: '482915', p_player_token: TOKEN, p_action: 'redeem', p_id: VOUCHER },
      STAFF,
    );
    await actOnDeviceCard(TOKEN, 'check_in', '', '482915');
    expect(state.deviceRpc).toHaveBeenCalledWith(
      'device_card_action',
      SECRET,
      expect.objectContaining({ p_action: 'check_in', p_id: null }),
      STAFF,
    );
  });
  it('checks everything it can before calling the database', async () => {
    expect(await actOnDeviceCard('nope', 'check_in', '', '482915')).toMatchObject({
      error: bo.scan.errors.invalid,
    });
    expect(await actOnDeviceCard(TOKEN, 'dance' as never, '', '482915')).toMatchObject({
      error: bo.scan.errors.generic,
    });
    expect(await actOnDeviceCard(TOKEN, 'redeem', 'x', '482915')).toMatchObject({
      error: bo.scan.errors.generic,
    });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '12')).toEqual({
      ok: false,
      error: bo.device.pinFormat,
      rescan: false,
    });
    state.cookies = fakeCookies({ dc_device: SECRET });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '482915')).toEqual({
      ok: false,
      error: bo.device.lockedOut,
      rescan: true,
    });
    expect(state.deviceRpc).not.toHaveBeenCalled();
  });
  it('explains refusals; a locked PIN also locks the tablet', async () => {
    const answer = (data: unknown, error: unknown = null) =>
      state.deviceRpc.mockResolvedValueOnce({ data, error });
    answer({ ok: false, error: 'pin_wrong' });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '000001')).toEqual({
      ok: false,
      error: bo.device.pinWrong,
      rescan: false,
    });
    answer({ ok: false, error: 'pin_no_pin' });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '000001')).toMatchObject({
      error: bo.device.pinNone,
      rescan: false,
    });
    answer({ ok: false, error: 'pin_device_suspended' });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '000001')).toMatchObject({
      error: bo.device.suspended,
      rescan: true,
    });
    answer({ ok: false, error: 'device_revoked' });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '000001')).toMatchObject({
      error: bo.device.revoked,
    });
    answer({ ok: false, error: 'already_redeemed' });
    expect(await actOnDeviceCard(TOKEN, 'redeem', VOUCHER, '482915')).toMatchObject({
      ok: false,
    });
    answer({});
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '482915')).toMatchObject({
      error: bo.scan.errors.generic,
    });
    answer(null, { message: 'boom' });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '482915')).toMatchObject({
      error: bo.scan.errors.generic,
    });
    expect(state.cookies.set).not.toHaveBeenCalledWith('dc_unlock', '', expect.anything());
    answer({ ok: false, error: 'pin_locked' });
    expect(await actOnDeviceCard(TOKEN, 'check_in', '', '000001')).toEqual({
      ok: false,
      error: bo.device.pinLocked,
      rescan: true,
    });
    expect(state.cookies.set).toHaveBeenCalledWith(
      'dc_unlock',
      '',
      expect.objectContaining({ maxAge: 0 }),
    );
  });
});
