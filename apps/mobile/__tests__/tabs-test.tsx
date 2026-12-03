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

  it.each([
    ['/book', 'Réserver'],
    ['/loyalty', 'Fidélité'],
    ['/training', 'Entraînement'],
    ['/account', 'Mon compte'],
  ])('renders the %s placeholder', async (url, title) => {
    await renderRouter(appDir, { initialUrl: url });
    expect(screen).toHavePathname(url);
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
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
});
