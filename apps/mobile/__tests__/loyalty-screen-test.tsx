import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { act } from 'react';
import { HomeOverview } from '@/components/HomeOverview';
import { LoyaltyScreen } from '@/components/LoyaltyScreen';
import { ProgressBar } from '@/components/loyalty';
import { seenLevelKey, type KeyValueStore } from '@/lib/levelCelebration';
import type { ClaimResult, LoyaltyOverview, WitnessRequestResult } from '@/lib/loyalty';
import { objective, overview } from './fixtures/loyalty';

function store(seen?: number): KeyValueStore {
  const data = new Map<string, string>(seen ? [[seenLevelKey('u1'), String(seen)]] : []);
  return {
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
  };
}

function api(
  overrides: Partial<{
    overview: () => Promise<LoyaltyOverview>;
    claimSelfDeclared: (id: string) => Promise<ClaimResult>;
    requestWitness: (id: string) => Promise<WitnessRequestResult>;
  }> = {},
) {
  return {
    overview: jest.fn(async () => overview()),
    claimSelfDeclared: jest.fn(async (): Promise<ClaimResult> => ({ ok: true, completed: true })),
    requestWitness: jest.fn(async (): Promise<WitnessRequestResult> => ({
      ok: true,
      claim_id: 'c1',
      expires_at: '',
    })),
    ...overrides,
  };
}

async function renderLoyalty(a = api(), seen = 1) {
  const onShowQr = jest.fn();
  const view = await render(
    <LoyaltyScreen
      api={a}
      userId="u1"
      refreshKey={0}
      onShowQr={onShowQr}
      onOpenWallet={jest.fn()}
      store={store(seen)}
    />,
  );
  await screen.findAllByText('Niveau 01 – Rookie');
  return { ...view, onShowQr, api: a };
}

const row = (id: string) => within(screen.getByTestId(`objective-${id}`));

describe('LoyaltyScreen', () => {
  it('shows a spinner while loading, then the current level and overall progress', async () => {
    let resolve: (o: LoyaltyOverview) => void = () => {};
    const a = api({ overview: jest.fn(() => new Promise((r) => (resolve = r))) });
    await render(
      <LoyaltyScreen
        api={a}
        userId="u1"
        refreshKey={0}
        onShowQr={jest.fn()}
        onOpenWallet={jest.fn()}
        store={store(1)}
      />,
    );
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    await act(async () => resolve(overview()));
    expect(screen.getAllByText('Niveau 01 – Rookie').length).toBeGreaterThan(0);
    expect(screen.getByText('1/7 objectifs')).toBeTruthy();
    expect(screen.getByText("Encore 3 déclarations possibles aujourd'hui.")).toBeTruthy();
  });

  it('lists every level with its objectives, and locked levels as locked', async () => {
    await renderLoyalty();
    expect(screen.getByText('Les premières fléchettes')).toBeTruthy();
    expect(screen.getByText('1/6 · 10 pour débloquer le niveau suivant')).toBeTruthy();
    expect(screen.getByText('Niveau 02 – Challenger · 🔒 Verrouillé')).toBeTruthy();
    expect(screen.getByText(/Terminez le niveau précédent/)).toBeTruthy();
    expect(row('auto').getByText('✓ Réussi')).toBeTruthy();
    expect(row('visits').getByText('1/2')).toBeTruthy();
    expect(row('staff').getByText('Validé par le staff')).toBeTruthy();
    expect(row('revoked').getByText('Annulé par le club : non confirmé')).toBeTruthy();
    expect(row('revoked').queryByText("J'ai réussi")).toBeNull();
    expect(row('locked').queryByText("J'ai réussi")).toBeNull();
  });

  it('claims a self-declared objective and reloads', async () => {
    const { api: a } = await renderLoyalty();
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(a.claimSelfDeclared).toHaveBeenCalledWith('self');
    expect(screen.getByText('Objectif réussi, bravo !')).toBeTruthy();
    expect(a.overview).toHaveBeenCalledTimes(2);
  });

  it('shows counter progress after a claim on a counter', async () => {
    const a = api({
      claimSelfDeclared: jest.fn(
        async () => ({ ok: true, completed: false, progress: 2, target: 5 }) as const,
      ),
    });
    await renderLoyalty(a);
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(screen.getByText("C'est noté : 2/5.")).toBeTruthy();
  });

  it('celebrates a level unlocked by a claim', async () => {
    const a = api({
      claimSelfDeclared: jest.fn(
        async () =>
          ({
            ok: true,
            completed: true,
            level_unlocked: { id: 'l2', position: 2, name: { fr: '02 Challenger' } },
          }) as const,
      ),
    });
    await renderLoyalty(a);
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(screen.getByText('Nouveau niveau !')).toBeTruthy();
    expect(screen.getByText('Vous passez au Niveau 02 – Challenger.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Continuer'));
    await waitFor(() => expect(screen.queryByText('Nouveau niveau !')).toBeNull());
  });

  it('shows refused claims, and a connection error when the call fails', async () => {
    const a = api({
      claimSelfDeclared: jest
        .fn()
        .mockResolvedValueOnce({ ok: false, error: 'daily_limit' })
        .mockRejectedValueOnce(new Error('offline')),
    });
    await renderLoyalty(a);
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(screen.getByText('Limite du jour atteinte. Revenez demain !')).toBeTruthy();
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(screen.getByText('Une erreur est survenue. Vérifiez votre connexion.')).toBeTruthy();
  });

  it('disables claims when none are left today', async () => {
    const a = api({ overview: jest.fn(async () => overview({ self_declared_left: 0 })) });
    await renderLoyalty(a);
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(a.claimSelfDeclared).not.toHaveBeenCalled();
  });

  it('shows a spinner on the objective being claimed', async () => {
    let resolve: (r: ClaimResult) => void = () => {};
    const a = api({ claimSelfDeclared: jest.fn(() => new Promise((r) => (resolve = r))) });
    await renderLoyalty(a);
    await fireEvent.press(row('self').getByText("J'ai réussi"));
    expect(row('self').getByLabelText('Chargement…')).toBeTruthy();
    await act(async () => resolve({ ok: true, completed: true }));
  });

  it('asks for a witness, then shows the pending request with the QR code button', async () => {
    const pending = overview();
    pending.levels[0]!.objectives[3] = objective({
      id: 'witness',
      mode: 'witnessed',
      pending_claim: { id: 'c1', expires_at: new Date(2026, 11, 4, 21, 30).toISOString() },
    });
    const a = api({
      overview: jest.fn().mockResolvedValueOnce(overview()).mockResolvedValue(pending),
    });
    const { onShowQr } = await renderLoyalty(a);
    await fireEvent.press(row('witness').getByText('Demander un témoin'));
    expect(a.requestWitness).toHaveBeenCalledWith('witness');
    expect(row('witness').getByText(/Demande valable jusqu'à 21:30/)).toBeTruthy();
    await fireEvent.press(row('witness').getByText('Afficher mon code QR'));
    expect(onShowQr).toHaveBeenCalled();
  });

  it('explains a refused witness request', async () => {
    const a = api({
      requestWitness: jest.fn(async () => ({ ok: false, error: 'not_checked_in' }) as const),
    });
    await renderLoyalty(a);
    await fireEvent.press(row('witness').getByText('Demander un témoin'));
    expect(screen.getByText(/Enregistrez-vous d'abord au club/)).toBeTruthy();
  });

  it('offers a retry when loading fails', async () => {
    const a = api({
      overview: jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(overview()),
    });
    await render(
      <LoyaltyScreen
        api={a}
        userId="u1"
        refreshKey={0}
        onShowQr={jest.fn()}
        onOpenWallet={jest.fn()}
        store={store(1)}
      />,
    );
    await fireEvent.press(await screen.findByText('Réessayer'));
    expect(await screen.findByText('1/7 objectifs')).toBeTruthy();
  });

  it('works without a current level and shows descriptions', async () => {
    const o = overview({ current_level_id: null });
    o.levels[0]!.objectives[0] = objective({ id: 'auto', description: { fr: 'Une description' } });
    await render(
      <LoyaltyScreen
        api={api({ overview: async () => o })}
        userId="u1"
        refreshKey={0}
        onShowQr={jest.fn()}
        onOpenWallet={jest.fn()}
        store={store(1)}
      />,
    );
    expect(await screen.findByText('Une description')).toBeTruthy();
  });
});

describe('HomeOverview', () => {
  it('shows the level, the overall count and the next objective', async () => {
    const onOpen = jest.fn();
    await render(
      <HomeOverview api={api()} userId="u1" refreshKey={0} onOpen={onOpen} store={store(1)} />,
    );
    expect(await screen.findByText('Niveau 01 – Rookie')).toBeTruthy();
    expect(screen.getByText('1/7 objectifs')).toBeTruthy();
    expect(screen.getByText('Deuxième visite')).toBeTruthy();
    expect(screen.getByText('1/2')).toBeTruthy();
    await fireEvent.press(screen.getByText('Ma progression'));
    expect(onOpen).toHaveBeenCalled();
  });

  it('says when the level is complete, and celebrates a new level', async () => {
    const o = overview({ next_objective: null, current_level_id: 'l2' });
    await render(
      <HomeOverview
        api={api({ overview: async () => o })}
        userId="u1"
        refreshKey={0}
        onOpen={jest.fn()}
        store={store(1)}
      />,
    );
    expect(await screen.findByText('Tous les objectifs de ce niveau sont réussis.')).toBeTruthy();
    expect(await screen.findByText('Nouveau niveau !')).toBeTruthy();
  });

  it('hides the progress of a one-off next objective, and works without a current level', async () => {
    const o = overview({
      current_level_id: null,
      next_objective: objective({ id: 'x', title: { fr: 'Unique' } }),
    });
    await render(
      <HomeOverview
        api={api({ overview: async () => o })}
        userId="u1"
        refreshKey={0}
        onOpen={jest.fn()}
        store={store(1)}
      />,
    );
    expect(await screen.findByText('Unique')).toBeTruthy();
    expect(screen.queryByText('0/1')).toBeNull();
  });

  it('renders nothing while loading and an error when loading fails', async () => {
    const failing = api({ overview: jest.fn(async () => Promise.reject(new Error('offline'))) });
    await render(
      <HomeOverview api={failing} userId="u1" refreshKey={0} onOpen={jest.fn()} store={store(1)} />,
    );
    expect(await screen.findByText('Impossible de charger votre progression.')).toBeTruthy();
  });
});

describe('ProgressBar', () => {
  it('caps the value at the maximum and handles an empty maximum', async () => {
    await render(<ProgressBar value={7} max={5} />);
    expect(screen.getByRole('progressbar').props.accessibilityValue).toEqual({
      min: 0,
      max: 5,
      now: 5,
    });
    await render(<ProgressBar value={1} max={0} />);
    expect(screen.getByRole('progressbar').props.accessibilityValue.now).toBe(0);
  });
});
