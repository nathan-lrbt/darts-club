import { renderRouter, screen } from 'expo-router/testing-library';
import { fireEvent, waitFor } from '@testing-library/react-native';
import path from 'path';
import { act } from 'react';

const appDir = path.resolve(__dirname, '../src/app');

jest.mock('@/lib/session', () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => ({
    status: 'ready',
    userId: 'user-1',
    email: 'pia@example.test',
    refresh: jest.fn(),
  }),
}));
jest.mock('@/lib/auth');
jest.mock('@/lib/api', () => ({
  checkIn: jest.fn(),
  fetchCheckInStatus: jest.fn(async () => ({ checkedIn: false })),
  fetchResourceByCode: jest.fn(async () => ({ id: 'r1', name: 'T2', type: 'traditional_lane' })),
  fetchPlayerQrToken: jest.fn(async () => ({
    token: 'dcp1.route-test',
    expiresAt: new Date(Date.now() + 120_000),
  })),
}));

jest.mock('@/lib/bookings', () => {
  const actual = jest.requireActual('@/lib/bookings');
  return {
    ...actual,
    bookingsApi: {
      options: jest.fn(async () => ({
        resources: [{ id: 't1', name: 'T1', type: 'traditional_lane', max_capacity: 8 }],
        durations: [60],
        horizonDays: 7,
        freeCancelMinutes: 120,
        prices: {},
      })),
      slots: jest.fn(async () => []),
      mine: jest.fn(async () => []),
    },
  };
});

jest.mock('@/lib/loyalty', () => {
  const actual = jest.requireActual('@/lib/loyalty');
  const { objective, overview } = jest.requireActual('./fixtures/loyalty');
  const data = overview();
  data.levels[0].objectives[3] = objective({
    id: 'witness',
    mode: 'witnessed',
    pending_claim: { id: 'c1', expires_at: '2026-12-04T21:30:00Z' },
  });
  return {
    ...actual,
    loyaltyApi: {
      overview: jest.fn(async () => data),
      claimSelfDeclared: jest.fn(),
      requestWitness: jest.fn(),
      witnessLookup: jest.fn(async () => ({ ok: true, nickname: 'Pia', claims: [] })),
      witnessConfirm: jest.fn(),
    },
  };
});

const mockProfileUpdate = jest.fn((_values: unknown) => ({ eq: async () => ({ error: null }) }));
jest.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ update: (v: unknown) => mockProfileUpdate(v) }) },
}));

jest.mock('@/lib/profile', () => ({
  ...jest.requireActual('@/lib/profile'),
  profileApi: {
    load: jest.fn(async () => ({
      firstName: 'Pia',
      lastName: 'Muster',
      nickname: 'piaM',
      phone: null,
      language: 'fr',
      avatarPath: null,
      birthdate: '2000-01-31',
    })),
    avatarUrl: jest.fn(async () => null),
    save: jest.fn(async () => undefined),
  },
}));

jest.mock('@/lib/rewards', () => ({
  ...jest.requireActual('@/lib/rewards'),
  rewardsApi: {
    wallet: jest.fn(async () => ({
      badges: [],
      statuses: [{ id: 's1', title: { fr: '1205 VIP' } }],
      available: [
        {
          id: 'v1',
          title: { fr: 'Boisson offerte' },
          description: null,
          alcohol_category: 'none',
          expires_at: null,
          available_from: null,
        },
      ],
      redeemed: [],
      expired: [],
    })),
  },
}));

describe('tab navigation', () => {
  it('opens on the home tab in French by default', async () => {
    await renderRouter(appDir, { initialUrl: '/' });
    expect(screen).toHavePathname('/');
    expect(screen.getAllByText('Accueil').length).toBeGreaterThan(0);
  });

  it('shows the five tabs and navigates between them', async () => {
    await renderRouter(appDir, { initialUrl: '/' });
    for (const label of ['Accueil', 'Réserver', 'Fidélité', 'Entraînement', 'Mon compte']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    await fireEvent.press(screen.getByText('Réserver'));
    await waitFor(() => expect(screen).toHavePathname('/book'));
  });

  it('opens the booking form on the Book tab, and My bookings from it', async () => {
    await renderRouter(appDir, { initialUrl: '/book' });
    expect(await screen.findByText(/Plus rien de libre ce jour-là/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Mes réservations' }));
    await waitFor(() => expect(screen).toHavePathname('/my-bookings'));
    expect(await screen.findByText("Aucune réservation pour l'instant.")).toBeTruthy();
  });

  it.each([
    ['/training', 'Entraînement'],
    ['/account', 'Mon compte'],
  ])('renders the %s placeholder', async (url, title) => {
    await renderRouter(appDir, { initialUrl: url });
    expect(screen).toHavePathname(url);
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
  });

  it('shows loyalty progress on the home tab and opens the Loyalty tab from it', async () => {
    await renderRouter(appDir, { initialUrl: '/' });
    expect(await screen.findByText('Ma progression')).toBeTruthy();
    await fireEvent.press(screen.getByText('Ma progression'));
    await waitFor(() => expect(screen).toHavePathname('/loyalty'));
  });

  it('opens My QR code from a pending witness request in the Loyalty tab', async () => {
    await renderRouter(appDir, { initialUrl: '/loyalty' });
    await fireEvent.press(await screen.findByText('Afficher mon code QR'));
    await waitFor(() => expect(screen).toHavePathname('/my-qr'));
  });

  it("opens the witness screen from a scanned player's code, then goes back", async () => {
    await renderRouter(appDir, { initialUrl: '/' });
    await fireEvent.press(screen.getByText('Scanner'));
    const camera = await screen.findByTestId('camera');
    const player = `dcp1.11111111-1111-1111-1111-111111111111.1700000000.${'A'.repeat(43)}`;
    await act(async () => camera.props.onBarcodeScanned({ data: player }));
    expect(await screen.findByText("Ce joueur n'a aucune demande en attente.")).toBeTruthy();
    await fireEvent.press(screen.getByText('Terminé'));
    await waitFor(() => expect(screen).toHavePathname('/'));
  });

  it('shows the badges on the account tab and opens the wallet from it', async () => {
    await renderRouter(appDir, { initialUrl: '/account' });
    expect(await screen.findByText('★ 1205 VIP')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mes récompenses'));
    await waitFor(() => expect(screen).toHavePathname('/wallet'));
    expect(await screen.findByText('Boisson offerte')).toBeTruthy();
    await fireEvent.press(screen.getByText('Afficher mon code QR'));
    await waitFor(() => expect(screen).toHavePathname('/my-qr'));
  });

  it('opens the profile editor from the account tab and comes back after saving', async () => {
    await renderRouter(appDir, { initialUrl: '/account' });
    expect(await screen.findByText('Pia Muster')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Modifier mon profil' }));
    await waitFor(() => expect(screen).toHavePathname('/profile'));
    await fireEvent.changeText(await screen.findByLabelText('Pseudo (facultatif)'), 'Pia180');
    await fireEvent.press(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen).toHavePathname('/account'));
  });

  it('opens the email change from the account tab', async () => {
    await renderRouter(appDir, { initialUrl: '/account' });
    await fireEvent.press(await screen.findByRole('link', { name: "Changer d'e-mail" }));
    await waitFor(() => expect(screen).toHavePathname('/change-email'));
    expect(screen.getByLabelText('Nouvelle adresse e-mail')).toBeTruthy();
  });

  it('hides the test error outside staging builds', async () => {
    await renderRouter(appDir, { initialUrl: '/account' });
    await screen.findByRole('header', { name: 'Mon compte' });
    expect(screen.queryByText('Envoyer une erreur de test (staging)')).toBeNull();
  });

  it('sends the test error from the account tab of a staging build', async () => {
    const testError = jest.requireActual<typeof import('@/lib/testError')>('@/lib/testError');
    const send = jest.spyOn(testError, 'sendTestErrors').mockResolvedValue();
    const enabled = jest.spyOn(testError, 'testErrorsEnabled').mockReturnValue(true);
    try {
      await renderRouter(appDir, { initialUrl: '/account' });
      await fireEvent.press(await screen.findByText('Envoyer une erreur de test (staging)'));
      expect(send).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('Erreur de test envoyée.')).toBeTruthy();
    } finally {
      send.mockRestore();
      enabled.mockRestore();
    }
  });

  it('opens the wallet from the Loyalty tab', async () => {
    await renderRouter(appDir, { initialUrl: '/loyalty' });
    await fireEvent.press(await screen.findByText('Mes récompenses'));
    await waitFor(() => expect(screen).toHavePathname('/wallet'));
  });

  it('opens My QR code from the home tab', async () => {
    await renderRouter(appDir, { initialUrl: '/' });
    await fireEvent.press(screen.getByText('Mon code QR'));
    await waitFor(() => expect(screen).toHavePathname('/my-qr'));
    expect(await screen.findByText('dcp1.route-test')).toBeTruthy();
  });

  it('opens the scanner from the home tab', async () => {
    await renderRouter(appDir, { initialUrl: '/' });
    await fireEvent.press(screen.getByText('Scanner'));
    await waitFor(() => expect(screen).toHavePathname('/scan'));
  });

  it('opens a lane sticker link and offers the check-in scan', async () => {
    await renderRouter(appDir, { initialUrl: '/r/abcd1234' });
    expect(await screen.findByText('Piste T2')).toBeTruthy();
    await fireEvent.press(screen.getByText('Scanner'));
    await waitFor(() => expect(screen).toHavePathname('/scan'));
  });

  it('goes from a scanned lane sticker to its screen', async () => {
    await renderRouter(appDir, { initialUrl: '/scan' });
    const camera = await screen.findByTestId('camera');
    await act(async () => camera.props.onBarcodeScanned({ data: 'dartclub1205://r/abcd1234' }));
    await waitFor(() => expect(screen).toHavePathname('/r/abcd1234'));
  });

  it('switches to English from the account tab and stays there', async () => {
    const { i18n } = jest.requireActual('@/lib/i18n');
    try {
      await renderRouter(appDir, { initialUrl: '/account' });
      await fireEvent.press(await screen.findByRole('radio', { name: 'English' }));
      await waitFor(() => expect(screen.getAllByText('Book').length).toBeGreaterThan(0));
      expect(screen).toHavePathname('/account');
      expect(screen.getByRole('header', { name: 'My account' })).toBeTruthy();
      expect(screen.getByText('Sign out')).toBeTruthy();
      expect(await screen.findByText('Nickname: piaM')).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Edit my profile' })).toBeTruthy();
      expect(mockProfileUpdate).toHaveBeenCalledWith({ language: 'en' });
    } finally {
      await act(async () => {
        await i18n.changeLanguage('fr');
      });
    }
  });
});
