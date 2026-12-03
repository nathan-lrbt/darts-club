import { renderRouter, screen } from 'expo-router/testing-library';
import { fireEvent, waitFor } from '@testing-library/react-native';
import path from 'path';

const appDir = path.resolve(__dirname, '../src/app');

jest.mock('@/lib/api', () => ({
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
});
