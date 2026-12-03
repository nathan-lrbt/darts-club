import type { Level, LoyaltyOverview, Objective } from '@/lib/loyalty';

export function objective(overrides: Partial<Objective> & { id: string }): Objective {
  return {
    position: 1,
    title: { fr: `Objectif ${overrides.id}`, en: `Objective ${overrides.id}` },
    description: null,
    kind: 'one_off',
    target: 1,
    mode: 'automatic',
    progress: 0,
    completed: false,
    revoke_reason: null,
    pending_claim: null,
    ...overrides,
  };
}

export function level(overrides: Partial<Level> & { id: string; position: number }): Level {
  return {
    name: { fr: `0${overrides.position} Niveau`, en: `0${overrides.position} Level` },
    tagline: null,
    unlock_threshold: 10,
    unlocked: false,
    completed: 0,
    objectives: [],
    ...overrides,
  };
}

/** Rookie (unlocked, one objective of each mode) and a locked Challenger. */
export function overview(overrides: Partial<LoyaltyOverview> = {}): LoyaltyOverview {
  const rookie = level({
    id: 'l1',
    position: 1,
    name: { fr: '01 Rookie' },
    tagline: { fr: 'Les premières fléchettes', en: 'Your first darts' },
    unlocked: true,
    completed: 1,
    objectives: [
      objective({ id: 'auto', title: { fr: 'Créer votre compte' }, completed: true, progress: 1 }),
      objective({
        id: 'visits',
        title: { fr: 'Deuxième visite' },
        kind: 'counter',
        target: 2,
        progress: 1,
      }),
      objective({ id: 'self', title: { fr: 'Toucher la cible 10 fois' }, mode: 'self_declared' }),
      objective({ id: 'witness', title: { fr: 'Faire 80 en une volée' }, mode: 'witnessed' }),
      objective({ id: 'staff', title: { fr: 'Titre de Légende' }, mode: 'staff' }),
      objective({
        id: 'revoked',
        title: { fr: 'Objectif annulé' },
        mode: 'self_declared',
        revoke_reason: 'non confirmé',
      }),
    ],
  });
  const challenger = level({
    id: 'l2',
    position: 2,
    name: { fr: '02 Challenger' },
    objectives: [
      objective({ id: 'locked', title: { fr: 'Jouer 5 parties' }, mode: 'self_declared' }),
    ],
  });
  return {
    current_level_id: 'l1',
    completed_total: 1,
    objectives_total: 7,
    self_declared_left: 3,
    levels: [rookie, challenger],
    next_objective: rookie.objectives[1] ?? null,
    ...overrides,
  };
}
