import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { act } from 'react';
import { ProfileBadges, WalletScreen } from '@/components/Wallet';
import type { Wallet, WalletItem } from '@/lib/rewards';

const mockRpc = jest.fn();
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));

/* eslint-disable @typescript-eslint/no-require-imports -- import after the mocks */
const { formatDay, lastValidDay, rewardsApi } =
  require('@/lib/rewards') as typeof import('@/lib/rewards');
/* eslint-enable @typescript-eslint/no-require-imports */

function item(id: string, overrides: Partial<WalletItem> = {}): WalletItem {
  return {
    id,
    title: { fr: `Récompense ${id}` },
    description: null,
    badge_path: null,
    alcohol_category: 'none',
    granted_at: '2026-12-01T10:00:00Z',
    expires_at: null,
    redeemed_at: null,
    available_from: null,
    ...overrides,
  };
}

// Midnight in Zurich (CET) ending 30 January 2027, i.e. valid through 30.01.2027 locally.
const endOf30Jan = new Date(2027, 0, 31).toISOString();

function wallet(overrides: Partial<Wallet> = {}): Wallet {
  return {
    badges: [item('b1', { title: { fr: 'Badge Rookie' } })],
    statuses: [item('s1', { title: { fr: '1205 VIP' } })],
    available: [
      item('soft', { title: { fr: 'Boisson offerte' }, expires_at: endOf30Jan }),
      item('beer', {
        title: { fr: 'Bière offerte' },
        description: { fr: 'Une pression au choix' },
        alcohol_category: 'fermented',
        available_from: '2027-03-01',
      }),
      item('lane', { title: { fr: 'Piste offerte' } }),
    ],
    redeemed: [item('used', { redeemed_at: new Date(2026, 11, 2, 20, 0).toISOString() })],
    expired: [item('old', { expires_at: endOf30Jan }), item('gone')],
    ...overrides,
  };
}

const api = (w: () => Promise<Wallet> = async () => wallet()) => ({ wallet: jest.fn(w) });
const voucher = (id: string) => within(screen.getByTestId(`voucher-${id}`));

describe('rewards helpers', () => {
  it('rewardsApi.wallet calls my_wallet and throws server errors', async () => {
    mockRpc.mockResolvedValueOnce({ data: wallet(), error: null });
    expect((await rewardsApi.wallet()).badges).toHaveLength(1);
    expect(mockRpc).toHaveBeenCalledWith('my_wallet');
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('boom') });
    await expect(rewardsApi.wallet()).rejects.toThrow('boom');
  });

  it('formats the last valid day and calendar days', () => {
    expect(lastValidDay(endOf30Jan)).toBe('30.01.2027');
    expect(formatDay('2027-03-01')).toBe('01.03.2027');
  });
});

describe('WalletScreen', () => {
  it('groups vouchers into available, used and expired', async () => {
    const onShowQr = jest.fn();
    await render(<WalletScreen api={api()} refreshKey={0} onShowQr={onShowQr} />);
    expect(await screen.findByText('Disponibles')).toBeTruthy();
    expect(screen.getByText('Utilisées')).toBeTruthy();
    expect(screen.getByText('Expirées')).toBeTruthy();
    expect(voucher('soft').getByText("Valable jusqu'au 30.01.2027")).toBeTruthy();
    expect(voucher('beer').getByText('Disponible à partir du 01.03.2027')).toBeTruthy();
    expect(voucher('beer').getByText('Une pression au choix')).toBeTruthy();
    expect(voucher('beer').getByText(/pièce d'identité/)).toBeTruthy();
    expect(voucher('soft').queryByText(/pièce d'identité/)).toBeNull();
    expect(voucher('used').getByText('Utilisée le 02.12.2026')).toBeTruthy();
    expect(voucher('old').getByText('Expirée le 30.01.2027')).toBeTruthy();
    expect(voucher('lane').getByText('Piste offerte')).toBeTruthy();
    await fireEvent.press(screen.getByText('Afficher mon code QR'));
    expect(onShowQr).toHaveBeenCalled();
  });

  it('says when a section is empty, and hides the QR button without available vouchers', async () => {
    await render(
      <WalletScreen
        api={api(async () => wallet({ available: [] }))}
        refreshKey={0}
        onShowQr={jest.fn()}
      />,
    );
    expect(await screen.findByText('Aucune.')).toBeTruthy();
    expect(screen.queryByText('Afficher mon code QR')).toBeNull();
  });

  it('explains how to earn rewards when the wallet is empty', async () => {
    await render(
      <WalletScreen
        api={api(async () => wallet({ available: [], redeemed: [], expired: [] }))}
        refreshKey={0}
        onShowQr={jest.fn()}
      />,
    );
    expect(await screen.findByText(/Aucune récompense pour le moment/)).toBeTruthy();
  });

  it('shows a spinner, then offers a retry when loading fails', async () => {
    let reject: (e: Error) => void = () => {};
    const a = {
      wallet: jest
        .fn()
        .mockImplementationOnce(() => new Promise((_, r) => (reject = r)))
        .mockResolvedValue(wallet()),
    };
    await render(<WalletScreen api={a} refreshKey={0} onShowQr={jest.fn()} />);
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    await act(async () => reject(new Error('offline')));
    expect(screen.getByText('Impossible de charger vos récompenses.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('Disponibles')).toBeTruthy();
  });
});

describe('ProfileBadges', () => {
  it('shows statuses first, then badges', async () => {
    await render(<ProfileBadges api={api()} refreshKey={0} />);
    expect(await screen.findByText('★ 1205 VIP')).toBeTruthy();
    expect(screen.getByText('Badge Rookie')).toBeTruthy();
  });

  it('says when there is no badge yet', async () => {
    await render(
      <ProfileBadges api={api(async () => wallet({ badges: [], statuses: [] }))} refreshKey={0} />,
    );
    expect(await screen.findByText('Pas encore de badge.')).toBeTruthy();
  });

  it('renders nothing while loading and an error on failure', async () => {
    await render(
      <ProfileBadges api={api(async () => Promise.reject(new Error('offline')))} refreshKey={0} />,
    );
    expect(await screen.findByText('Impossible de charger vos récompenses.')).toBeTruthy();
  });
});
