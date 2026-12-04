import { renderRouter, screen } from 'expo-router/testing-library';
import { fireEvent } from '@testing-library/react-native';
import path from 'path';
import type { ReactNode } from 'react';
import { signOut } from '@/lib/auth';
import type { AuthStatus } from '@/lib/session';

const appDir = path.resolve(__dirname, '../src/app');
let mockStatus: AuthStatus = 'signedOut';
const mockRefresh = jest.fn();

jest.mock('@/lib/session', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({
    status: mockStatus,
    userId: 'user-1',
    email: 'pia@example.test',
    refresh: mockRefresh,
    holdRedirects: () => () => {},
  }),
}));
jest.mock('@/lib/auth');
jest.mock('@/lib/api', () => ({
  fetchPlayerQrToken: jest.fn(async () => ({
    token: 't',
    expiresAt: new Date(Date.now() + 120_000),
  })),
}));

describe('root layout', () => {
  it('shows a loading indicator while the session is checked', async () => {
    mockStatus = 'loading';
    await renderRouter(appDir, { initialUrl: '/' });
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
  });

  it('offers a retry when offline', async () => {
    mockStatus = 'offline';
    await renderRouter(appDir, { initialUrl: '/' });
    expect(
      screen.getByText('Impossible de joindre le club. Vérifiez votre connexion.'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(mockRefresh).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Se déconnecter'));
    expect(signOut).toHaveBeenCalled();
  });

  it('shows sign-in when signed out, even for an app link', async () => {
    mockStatus = 'signedOut';
    await renderRouter(appDir, { initialUrl: '/my-qr' });
    expect(screen.getByText('Connexion')).toBeTruthy();
    expect(screen.queryByText('Mon code QR')).toBeNull();
  });

  it('only shows the device code screen for an unverified device', async () => {
    mockStatus = 'verifyDevice';
    await renderRouter(appDir, { initialUrl: '/' });
    expect(screen.getByText('Nouvel appareil')).toBeTruthy();
    expect(screen).toHavePathname('/verify-device');
  });

  it('shows the app when ready', async () => {
    mockStatus = 'ready';
    await renderRouter(appDir, { initialUrl: '/' });
    expect(screen.getAllByText('Accueil').length).toBeGreaterThan(0);
  });
});
