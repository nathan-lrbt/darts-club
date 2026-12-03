import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { MyQrCode, REFRESH_MARGIN_MS } from '@/components/MyQrCode';

const VALIDITY_MS = 120_000;
const tokenAt = (n: number) => ({
  token: `dcp1.token-${n}`,
  expiresAt: new Date(Date.now() + VALIDITY_MS),
});

describe('MyQrCode', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows the token and refreshes it before it expires', async () => {
    let n = 0;
    const fetchToken = jest.fn(async () => tokenAt(++n));
    await render(<MyQrCode fetchToken={fetchToken} />);

    expect(await screen.findByText('dcp1.token-1')).toBeTruthy();
    expect(fetchToken).toHaveBeenCalledTimes(1);

    // Just before the refresh point: still the first token.
    await act(async () => jest.advanceTimersByTime(VALIDITY_MS - REFRESH_MARGIN_MS - 1_000));
    expect(fetchToken).toHaveBeenCalledTimes(1);

    // At the refresh point (15 s before expiry) a new token replaces it.
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('dcp1.token-2')).toBeTruthy();
  });

  it('shows an error with a retry button when the code cannot be loaded', async () => {
    const fetchToken = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(tokenAt(1));
    await render(<MyQrCode fetchToken={fetchToken} />);

    expect(await screen.findByText(/Impossible d'afficher votre code/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('dcp1.token-1')).toBeTruthy();
  });

  it('never refreshes faster than every 5 seconds, and stops when closed', async () => {
    const fetchToken = jest.fn(async () => ({
      token: 'dcp1.short',
      expiresAt: new Date(Date.now() + 1_000),
    }));
    const { unmount } = await render(<MyQrCode fetchToken={fetchToken} />);
    await screen.findByText('dcp1.short');

    await act(async () => jest.advanceTimersByTime(4_999));
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(1));
    expect(fetchToken).toHaveBeenCalledTimes(2);

    await act(async () => unmount());
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it('ignores a response that arrives after the screen was closed', async () => {
    let resolve: (v: ReturnType<typeof tokenAt>) => void = () => {};
    const fetchToken = jest.fn(() => new Promise<ReturnType<typeof tokenAt>>((r) => (resolve = r)));
    const { unmount } = await render(<MyQrCode fetchToken={fetchToken} />);
    await act(async () => unmount());
    await act(async () => resolve(tokenAt(1)));
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });

  it('ignores an error that arrives after the screen was closed', async () => {
    let reject: (e: Error) => void = () => {};
    const fetchToken = jest.fn(() => new Promise<never>((_, r) => (reject = r)));
    const { unmount } = await render(<MyQrCode fetchToken={fetchToken} />);
    await act(async () => unmount());
    await act(async () => reject(new Error('late')));
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });
});
