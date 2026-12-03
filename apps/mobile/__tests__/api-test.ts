import { AppState } from 'react-native';

const mockRpc = jest.fn();
const mockStartAutoRefresh = jest.fn();
const mockStopAutoRefresh = jest.fn();
const mockMaybeSingle = jest.fn();
const mockEq = jest.fn(() => ({ maybeSingle: mockMaybeSingle }));
const mockSelect = jest.fn(() => ({ eq: mockEq }));
const mockFrom = jest.fn(() => ({ select: mockSelect }));
const mockCreateClient = jest.fn(() => ({
  rpc: mockRpc,
  from: mockFrom,
  auth: { startAutoRefresh: mockStartAutoRefresh, stopAutoRefresh: mockStopAutoRefresh },
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }));

let appStateListener: (state: string) => void = () => {};
jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
  appStateListener = listener as (state: string) => void;
  return { remove: jest.fn() } as never;
});

/* eslint-disable @typescript-eslint/no-require-imports -- import after the mocks */
const { checkIn, fetchCheckInStatus, fetchPlayerQrToken, fetchResourceByCode } =
  require('@/lib/api') as typeof import('@/lib/api');
/* eslint-enable @typescript-eslint/no-require-imports */

describe('supabase client', () => {
  it('persists the session in the secure store and never reads sessions from URLs', () => {
    expect(mockCreateClient).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        auth: expect.objectContaining({
          persistSession: true,
          detectSessionInUrl: false,
          storage: expect.any(Object),
        }),
      }),
    );
  });

  it('refreshes tokens only in the foreground', () => {
    appStateListener('active');
    expect(mockStartAutoRefresh).toHaveBeenCalled();
    appStateListener('background');
    expect(mockStopAutoRefresh).toHaveBeenCalled();
  });
});

describe('fetchPlayerQrToken', () => {
  it('calls player_qr_token and parses the expiry', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { token: 'dcp1.t', expires_at: '2026-12-05T18:02:00Z' },
      error: null,
    });
    await expect(fetchPlayerQrToken()).resolves.toEqual({
      token: 'dcp1.t',
      expiresAt: new Date('2026-12-05T18:02:00Z'),
    });
    expect(mockRpc).toHaveBeenCalledWith('player_qr_token');
  });

  it('throws the server error', async () => {
    const error = new Error('not_authorized');
    mockRpc.mockResolvedValueOnce({ data: null, error });
    await expect(fetchPlayerQrToken()).rejects.toBe(error);
  });
});

describe('checkIn', () => {
  it('sends the scanned code to check_in and returns the result', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { ok: true, status: 'checked_in', visit_day: '2026-12-05' },
      error: null,
    });
    await expect(checkIn('dcv1.1.s')).resolves.toEqual({
      ok: true,
      status: 'checked_in',
      visit_day: '2026-12-05',
    });
    expect(mockRpc).toHaveBeenCalledWith('check_in', { p_token: 'dcv1.1.s' });
  });

  it('throws the server error', async () => {
    const error = new Error('not_authorized');
    mockRpc.mockResolvedValueOnce({ data: null, error });
    await expect(checkIn('x')).rejects.toBe(error);
  });
});

describe('fetchCheckInStatus', () => {
  it('reads my_check_in_status', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { checked_in: true, visit_day: '2026-12-05' },
      error: null,
    });
    await expect(fetchCheckInStatus()).resolves.toEqual({ checkedIn: true });
    expect(mockRpc).toHaveBeenCalledWith('my_check_in_status');
  });

  it('throws the server error', async () => {
    const error = new Error('not_authorized');
    mockRpc.mockResolvedValueOnce({ data: null, error });
    await expect(fetchCheckInStatus()).rejects.toBe(error);
  });
});

describe('fetchResourceByCode', () => {
  it('looks the sticker code up among visible resources', async () => {
    mockMaybeSingle.mockResolvedValueOnce({
      data: { id: 'r1', name: 'T2', type: 'traditional_lane' },
      error: null,
    });
    await expect(fetchResourceByCode('abcd1234')).resolves.toEqual({
      id: 'r1',
      name: 'T2',
      type: 'traditional_lane',
    });
    expect(mockFrom).toHaveBeenCalledWith('resources');
    expect(mockSelect).toHaveBeenCalledWith('id, name, type');
    expect(mockEq).toHaveBeenCalledWith('code', 'abcd1234');
  });

  it('returns null for an unknown code', async () => {
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(fetchResourceByCode('zzzz0000')).resolves.toBeNull();
  });

  it('throws the server error', async () => {
    const error = new Error('boom');
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error });
    await expect(fetchResourceByCode('x')).rejects.toBe(error);
  });
});
