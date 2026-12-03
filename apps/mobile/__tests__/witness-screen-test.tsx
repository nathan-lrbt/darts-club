import { fireEvent, render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { WitnessScreen } from '@/components/WitnessScreen';
import type { ClaimResult, WitnessLookupResult } from '@/lib/loyalty';

const claim = {
  claim_id: 'c1',
  objective_id: 'o1',
  title: { fr: 'Faire 80 en une volée' },
  expires_at: '2026-12-04T21:30:00Z',
};

function api(
  lookup: () => Promise<WitnessLookupResult> = async () => ({
    ok: true,
    nickname: 'Pia',
    claims: [claim],
  }),
  confirm: (id: string) => Promise<ClaimResult> = async () => ({ ok: true, completed: true }),
) {
  return { witnessLookup: jest.fn(lookup), witnessConfirm: jest.fn(confirm) };
}

describe('WitnessScreen', () => {
  it('looks up the scanned player and confirms their request', async () => {
    const a = api();
    const onDone = jest.fn();
    await render(<WitnessScreen token="dcp1.t" api={a} onDone={onDone} />);
    expect(a.witnessLookup).toHaveBeenCalledWith('dcp1.t');
    expect(await screen.findByText('Demandes de Pia :')).toBeTruthy();
    expect(screen.getByText('Faire 80 en une volée')).toBeTruthy();
    await fireEvent.press(screen.getByText('Je confirme'));
    expect(a.witnessConfirm).toHaveBeenCalledWith('c1');
    expect(screen.getByText("Merci ! L'objectif est validé.")).toBeTruthy();
    expect(screen.queryByText('Je confirme')).toBeNull();
    await fireEvent.press(screen.getByText('Terminé'));
    expect(onDone).toHaveBeenCalled();
  });

  it('shows a spinner while confirming, then a refusal', async () => {
    let resolve: (r: ClaimResult) => void = () => {};
    const a = api(undefined, () => new Promise((r) => (resolve = r)));
    await render(<WitnessScreen token="dcp1.t" api={a} onDone={jest.fn()} />);
    await fireEvent.press(await screen.findByText('Je confirme'));
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    await act(async () => resolve({ ok: false, error: 'witness_limit' }));
    expect(screen.getByText(/limite de 5 validations/)).toBeTruthy();
  });

  it('reports a connection error on confirm', async () => {
    const a = api(undefined, async () => Promise.reject(new Error('offline')));
    await render(<WitnessScreen token="dcp1.t" api={a} onDone={jest.fn()} />);
    await fireEvent.press(await screen.findByText('Je confirme'));
    expect(screen.getByText('Impossible de valider. Vérifiez votre connexion.')).toBeTruthy();
  });

  it('says when there is no pending request, naming nobody without a nickname', async () => {
    await render(
      <WitnessScreen
        token="dcp1.t"
        api={api(async () => ({ ok: true, nickname: null, claims: [] }))}
        onDone={jest.fn()}
      />,
    );
    expect(await screen.findByText("Ce joueur n'a aucune demande en attente.")).toBeTruthy();
  });

  it('uses a neutral name when the player has no nickname', async () => {
    await render(
      <WitnessScreen
        token="dcp1.t"
        api={api(async () => ({ ok: true, nickname: null, claims: [claim] }))}
        onDone={jest.fn()}
      />,
    );
    expect(await screen.findByText('Demandes de ce joueur :')).toBeTruthy();
  });

  it('explains a refused lookup and a connection error', async () => {
    await render(
      <WitnessScreen
        token="dcp1.t"
        api={api(async () => ({ ok: false, error: 'not_checked_in' }))}
        onDone={jest.fn()}
      />,
    );
    expect(await screen.findByText(/Enregistrez-vous d'abord au club/)).toBeTruthy();

    await render(
      <WitnessScreen
        token="dcp1.t"
        api={api(async () => Promise.reject(new Error('offline')))}
        onDone={jest.fn()}
      />,
    );
    expect(
      await screen.findByText('Impossible de valider. Vérifiez votre connexion.'),
    ).toBeTruthy();
  });

  it('ignores a lookup that finishes after leaving the screen', async () => {
    let resolve: (r: WitnessLookupResult) => void = () => {};
    const { unmount } = await render(
      <WitnessScreen
        token="dcp1.t"
        api={api(() => new Promise((r) => (resolve = r)))}
        onDone={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    await unmount();
    await act(async () => resolve({ ok: true, nickname: 'Pia', claims: [] }));
  });
});
