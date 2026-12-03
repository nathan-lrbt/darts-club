const mockRpc = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: mockRpc,
    auth: { startAutoRefresh: jest.fn(), stopAutoRefresh: jest.fn() },
  }),
}));

/* eslint-disable @typescript-eslint/no-require-imports -- import after the mocks */
const { claimErrorMessage, currentLevel, levelLabel, loyaltyApi, timeOfDay, tr } =
  require('@/lib/loyalty') as typeof import('@/lib/loyalty');
const { i18n } = require('@/lib/i18n') as typeof import('@/lib/i18n');
const { overview } = require('./fixtures/loyalty') as typeof import('./fixtures/loyalty');
/* eslint-enable @typescript-eslint/no-require-imports */

describe('loyaltyApi', () => {
  beforeEach(() => mockRpc.mockReset());

  it.each([
    ['overview', [], 'my_loyalty', undefined],
    ['claimSelfDeclared', ['o1'], 'claim_self_declared', { p_objective: 'o1' }],
    ['requestWitness', ['o1'], 'request_witness', { p_objective: 'o1' }],
    ['witnessLookup', ['dcp1.x'], 'witness_lookup', { p_player_token: 'dcp1.x' }],
    ['witnessConfirm', ['c1'], 'witness_confirm', { p_claim_id: 'c1' }],
  ] as const)('%s calls %s', async (method, args, fn, params) => {
    mockRpc.mockResolvedValue({ data: { ok: true }, error: null });
    const call = loyaltyApi[method] as (...a: readonly string[]) => Promise<unknown>;
    await expect(call(...args)).resolves.toEqual({ ok: true });
    expect(mockRpc).toHaveBeenCalledWith(fn, params);
  });

  it('throws server errors', async () => {
    mockRpc.mockResolvedValue({ data: null, error: new Error('boom') });
    await expect(loyaltyApi.overview()).rejects.toThrow('boom');
  });
});

describe('display helpers', () => {
  afterEach(() => i18n.changeLanguage('fr'));

  it('tr picks the app language, with French as fallback', async () => {
    expect(tr({ fr: 'Bonjour', en: 'Hello' })).toBe('Bonjour');
    await i18n.changeLanguage('en');
    expect(tr({ fr: 'Bonjour', en: 'Hello' })).toBe('Hello');
    expect(tr({ fr: 'Bonjour' })).toBe('Bonjour');
  });

  it('levelLabel numbers the level and drops the number from its name', () => {
    expect(levelLabel({ position: 2, name: { fr: '02 Challenger' } })).toBe(
      'Niveau 02 – Challenger',
    );
    expect(levelLabel({ position: 3, name: { fr: 'Joueur' } })).toBe('Niveau 03 – Joueur');
    expect(levelLabel({ position: 12, name: { fr: '12' } })).toBe('Niveau 12');
  });

  it('currentLevel finds the current level', () => {
    expect(currentLevel(overview())?.id).toBe('l1');
    expect(currentLevel(overview({ current_level_id: null }))).toBeUndefined();
  });

  it('timeOfDay formats a local time', () => {
    expect(timeOfDay(new Date(2026, 11, 4, 9, 5).toISOString())).toBe('09:05');
  });

  it('claimErrorMessage translates known errors and falls back to a generic one', () => {
    expect(claimErrorMessage('loyalty', 'daily_limit')).toBe(
      'Limite du jour atteinte. Revenez demain !',
    );
    expect(claimErrorMessage('witness', 'witness_limit')).toMatch(/limite de 5/);
    expect(claimErrorMessage('loyalty', 'something_new')).toBe(
      'Une erreur est survenue. Vérifiez votre connexion.',
    );
  });
});
