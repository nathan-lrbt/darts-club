import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_KEY_STORAGE } from '@/lib/checkin-display';
import { CheckinDisplay, OFFLINE_RETRY_MS } from './CheckinDisplay';

const config = { url: 'https://db.example.test', publishableKey: 'pk' };
const ok = (n: number, ms = 60_000) => ({
  kind: 'ok' as const,
  token: `dcv1.${n}.sig`,
  expiresAt: new Date(Date.now() + ms),
});
const shownToken = () => screen.queryByTestId('checkin-qr')?.getAttribute('data-token') ?? null;
const flush = () => act(async () => {});

describe('CheckinDisplay', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('shows the pairing form when the screen has no device key, and no code', async () => {
    const fetchToken = vi.fn();
    render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    expect(screen.getByText('Associer cet écran')).toBeTruthy();
    expect(shownToken()).toBeNull();
    expect(fetchToken).not.toHaveBeenCalled();
  });

  it('pairs with a pasted key, then shows the code', async () => {
    const fetchToken = vi.fn(async () => ok(1));
    render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    fireEvent.change(screen.getByLabelText("Clé de l'appareil"), { target: { value: ' key-1 ' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Associer' }));
    await flush();
    expect(window.localStorage.getItem(DEVICE_KEY_STORAGE)).toBe('key-1');
    expect(fetchToken).toHaveBeenCalledWith(config, 'key-1');
    expect(shownToken()).toBe('dcv1.1.sig');
  });

  it('pairs at once when opened from an admin pairing link', async () => {
    const key = 'cd'.repeat(32);
    window.history.replaceState(null, '', `/display/checkin#key=${key}`);
    const fetchToken = vi.fn(async () => ok(1));
    render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    expect(fetchToken).toHaveBeenCalledWith(config, key);
    expect(shownToken()).toBe('dcv1.1.sig');
    expect(window.location.hash).toBe('');
  });

  it('ignores an empty pairing form', async () => {
    render(<CheckinDisplay config={config} fetchToken={vi.fn()} />);
    await flush();
    fireEvent.submit(screen.getByRole('button', { name: 'Associer' }));
    await flush();
    expect(window.localStorage.getItem(DEVICE_KEY_STORAGE)).toBeNull();
  });

  it('replaces the code when it expires (every 60 s)', async () => {
    window.localStorage.setItem(DEVICE_KEY_STORAGE, 'key-1');
    let n = 0;
    const fetchToken = vi.fn(async () => ok(++n));
    render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    expect(shownToken()).toBe('dcv1.1.sig');

    await act(async () => vi.advanceTimersByTime(59_000));
    expect(shownToken()).toBe('dcv1.1.sig');
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(shownToken()).toBe('dcv1.2.sig');
  });

  it('never refreshes more often than every 5 s', async () => {
    window.localStorage.setItem(DEVICE_KEY_STORAGE, 'key-1');
    const fetchToken = vi.fn(async () => ok(1, 0));
    render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    await act(async () => vi.advanceTimersByTime(4_999));
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(1));
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it('shows no code on a revoked or unknown device and forgets its key', async () => {
    window.localStorage.setItem(DEVICE_KEY_STORAGE, 'old-key');
    render(
      <CheckinDisplay
        config={config}
        fetchToken={vi.fn(async () => ({ kind: 'unauthorized' as const }))}
      />,
    );
    await flush();
    expect(shownToken()).toBeNull();
    expect(screen.getByText("Cet écran n'est pas (ou plus) enregistré.")).toBeTruthy();
    expect(window.localStorage.getItem(DEVICE_KEY_STORAGE)).toBeNull();
  });

  it('shows the offline state and retries every 10 s', async () => {
    window.localStorage.setItem(DEVICE_KEY_STORAGE, 'key-1');
    const fetchToken = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(ok(7));
    render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    expect(screen.getByText(/Connexion perdue/)).toBeTruthy();
    expect(shownToken()).toBeNull();
    await act(async () => vi.advanceTimersByTime(OFFLINE_RETRY_MS));
    expect(shownToken()).toBe('dcv1.7.sig');
  });

  it('stops refreshing when closed', async () => {
    window.localStorage.setItem(DEVICE_KEY_STORAGE, 'key-1');
    const fetchToken = vi.fn(async () => ok(1));
    const { unmount } = render(<CheckinDisplay config={config} fetchToken={fetchToken} />);
    await flush();
    unmount();
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });
});
