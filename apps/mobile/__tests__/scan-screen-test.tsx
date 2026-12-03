import { fireEvent, render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { ScanScreen, checkInOutcome } from '@/components/ScanScreen';
import type { CheckInResult } from '@/lib/api';

/* eslint-disable @typescript-eslint/no-require-imports -- mock state from jest.setup */
const camera = (
  require('expo-camera') as {
    __camera: { permission: { granted: boolean } | null; request: jest.Mock };
    /* eslint-enable @typescript-eslint/no-require-imports */
  }
).__camera;

const sig = 'A'.repeat(43);
const venue = `dcv1.42.${sig}`;
const hosts = ['club.example.test'];

async function scan(data: string) {
  const view = screen.getByTestId('camera');
  await act(async () => view.props.onBarcodeScanned({ data }));
}

function setup(checkIn: (t: string) => Promise<CheckInResult> = jest.fn()) {
  const onResource = jest.fn();
  return {
    onResource,
    checkIn,
    ui: <ScanScreen knownHosts={hosts} checkIn={checkIn} onResource={onResource} />,
  };
}

describe('ScanScreen', () => {
  beforeEach(() => {
    camera.permission = { granted: true };
    camera.request.mockReset();
  });

  it('shows nothing while the camera permission is loading', async () => {
    camera.permission = null;
    await render(setup().ui);
    expect(screen.queryByTestId('camera')).toBeNull();
  });

  it('asks for the camera permission when not granted', async () => {
    camera.permission = { granted: false };
    await render(setup().ui);
    expect(screen.getByText(/L'accès à la caméra/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Autoriser la caméra'));
    expect(camera.request).toHaveBeenCalled();
  });

  it('checks in with a venue code and welcomes the player', async () => {
    const checkIn = jest.fn(
      async () => ({ ok: true, status: 'checked_in', visit_day: '2026-12-05' }) as const,
    );
    const { ui } = setup(checkIn);
    await render(ui);
    await scan(venue);
    expect(checkIn).toHaveBeenCalledWith(venue);
    expect(screen.getByText('Bienvenue au 1205 !')).toBeTruthy();
  });

  it('handles one scan at a time (the camera repeats codes)', async () => {
    let resolve: (r: CheckInResult) => void = () => {};
    const checkIn = jest.fn(() => new Promise<CheckInResult>((r) => (resolve = r)));
    await render(setup(checkIn).ui);
    const onScanned = screen.getByTestId('camera').props.onBarcodeScanned;
    await act(async () => {
      onScanned({ data: venue });
      onScanned({ data: venue });
    });
    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    await act(async () =>
      resolve({ ok: true, status: 'already_checked_in', visit_day: '2026-12-05' }),
    );
    expect(screen.getByText("Vous êtes déjà enregistré aujourd'hui.")).toBeTruthy();
  });

  it('shows a connection error when check-in fails, and scans again', async () => {
    const checkIn = jest.fn(async () => {
      throw new Error('offline');
    });
    await render(setup(checkIn).ui);
    await scan(venue);
    expect(screen.getByText(/Une erreur est survenue/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Scanner à nouveau'));
    expect(screen.getByTestId('camera')).toBeTruthy();
    await scan(venue);
    expect(checkIn).toHaveBeenCalledTimes(2);
  });

  it('opens the resource screen for a lane sticker', async () => {
    const { ui, onResource } = setup();
    await render(ui);
    await scan('https://club.example.test/r/abcd1234');
    expect(onResource).toHaveBeenCalledWith('abcd1234');
  });

  it("recognizes a player's code", async () => {
    await render(setup().ui);
    await scan(`dcp1.11111111-1111-1111-1111-111111111111.1700000000.${sig}`);
    expect(screen.getByText(/Code d'un joueur reconnu/)).toBeTruthy();
  });

  it("hands a player's code to the witness flow", async () => {
    const onPlayer = jest.fn();
    const player = `dcp1.11111111-1111-1111-1111-111111111111.1700000000.${sig}`;
    await render(
      <ScanScreen
        knownHosts={hosts}
        checkIn={jest.fn()}
        onResource={jest.fn()}
        onPlayer={onPlayer}
      />,
    );
    await scan(player);
    expect(onPlayer).toHaveBeenCalledWith(player);
  });

  it('rejects unknown codes', async () => {
    await render(setup().ui);
    await scan('https://evil.example.test/r/abcd1234');
    expect(screen.getByText("Ce code n'est pas reconnu.")).toBeTruthy();
  });
});

describe('checkInOutcome', () => {
  it.each([
    [{ ok: true, status: 'checked_in', visit_day: 'd' }, 'scan.welcome', 'success'],
    [{ ok: true, status: 'already_checked_in', visit_day: 'd' }, 'scan.already', 'info'],
    [{ ok: false, error: 'closed' }, 'scan.closed', 'error'],
    [{ ok: false, error: 'rate_limited' }, 'scan.rateLimited', 'error'],
    [{ ok: false, error: 'expired' }, 'scan.stale', 'error'],
    [{ ok: false, error: 'invalid' }, 'scan.stale', 'error'],
  ] as [CheckInResult, string, string][])('maps %j to %s', (result, key, tone) => {
    expect(checkInOutcome(result)).toEqual({ key, tone });
  });
});
