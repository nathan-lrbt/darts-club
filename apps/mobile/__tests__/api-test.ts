import { AppState } from 'react-native';

const mockRpc = jest.fn();
const mockStartAutoRefresh = jest.fn();
const mockStopAutoRefresh = jest.fn();
const mockCreateClient = jest.fn(() => ({
  rpc: mockRpc,
  auth: { startAutoRefresh: mockStartAutoRefresh, stopAutoRefresh: mockStopAutoRefresh },
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }));

let appStateListener: (state: string) => void = () => {};
jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
  appStateListener = listener as (state: string) => void;
  return { remove: jest.fn() } as never;
});

// eslint-disable-next-line @typescript-eslint/no-require-imports -- import after the mocks
const { fetchPlayerQrToken } = require('@/lib/api') as typeof import('@/lib/api');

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
