import { fireEvent, render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { ResourceScreen } from '@/components/ResourceScreen';
import type { ResourceSummary } from '@/lib/api';

const lane: ResourceSummary = { id: 'r1', name: 'T2', type: 'traditional_lane' };
const table: ResourceSummary = { id: 'r2', name: 'Table 1', type: 'table' };

async function show(
  resource: ResourceSummary | null,
  checkedIn: boolean,
  onScanCheckIn = jest.fn(),
) {
  await render(
    <ResourceScreen
      code="abcd1234"
      fetchResource={async () => resource}
      fetchStatus={async () => ({ checkedIn })}
      onScanCheckIn={onScanCheckIn}
    />,
  );
  await act(async () => {});
  return onScanCheckIn;
}

describe('ResourceScreen', () => {
  it('asks a player who is not checked in to scan the venue code first', async () => {
    const onScanCheckIn = await show(lane, false);
    expect(screen.getByText('Piste T2')).toBeTruthy();
    expect(screen.getByText(/Scannez d'abord le code d'enregistrement/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Scanner'));
    expect(onScanCheckIn).toHaveBeenCalled();
  });

  it('confirms the lane for a checked-in player', async () => {
    await show(lane, true);
    expect(screen.getByText(/Vous êtes enregistré/)).toBeTruthy();
    expect(screen.queryByText('Scanner')).toBeNull();
  });

  it('names tables without the lane prefix', async () => {
    await show(table, true);
    expect(screen.getByText('Table 1')).toBeTruthy();
  });

  it('reports an unknown code', async () => {
    await show(null, true);
    expect(screen.getByText('Ce code de piste ou de table est inconnu.')).toBeTruthy();
  });

  it('shows a loading state, then an error if the lookup fails', async () => {
    let reject: (e: Error) => void = () => {};
    await render(
      <ResourceScreen
        code="abcd1234"
        fetchResource={() => new Promise((_, r) => (reject = r))}
        fetchStatus={async () => ({ checkedIn: true })}
        onScanCheckIn={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    await act(async () => reject(new Error('offline')));
    expect(screen.getByText(/Une erreur est survenue/)).toBeTruthy();
  });

  it('ignores results after leaving the screen', async () => {
    let resolve: (r: ResourceSummary) => void = () => {};
    let reject: (e: Error) => void = () => {};
    const first = await render(
      <ResourceScreen
        code="a"
        fetchResource={() => new Promise((r) => (resolve = r))}
        fetchStatus={async () => ({ checkedIn: true })}
        onScanCheckIn={jest.fn()}
      />,
    );
    await act(async () => first.unmount());
    await act(async () => resolve(lane));
    const second = await render(
      <ResourceScreen
        code="b"
        fetchResource={() => new Promise((_, r) => (reject = r))}
        fetchStatus={async () => ({ checkedIn: true })}
        onScanCheckIn={jest.fn()}
      />,
    );
    await act(async () => second.unmount());
    await act(async () => reject(new Error('late')));
    expect(screen.queryByText('Piste T2')).toBeNull();
  });
});
