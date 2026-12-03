import type { PlayerCard } from './card';

/** A player card like staff_player_card returns, for tests. */
export const TOKEN = `dcp1.11111111-1111-1111-1111-111111111111.1700000000.${'A'.repeat(43)}`;
export const OBJ = '22222222-2222-2222-2222-222222222222';
export const COUNTER = '33333333-3333-3333-3333-333333333333';
export const VOUCHER = '44444444-4444-4444-4444-444444444444';
export const SHOT = '55555555-5555-5555-5555-555555555555';

export const playerCard = (over: Partial<PlayerCard> = {}): PlayerCard => ({
  player: {
    id: '11111111-1111-1111-1111-111111111111',
    nickname: 'pia17',
    first_name: 'Pia',
    last_name: 'Muster',
    avatar_path: null,
    age: 17,
  },
  checked_in: false,
  level: { position: 1, name: { fr: '01 Rookie', en: '01 Rookie' } },
  statuses: [{ fr: '1205 VIP' }],
  vouchers: [
    {
      id: VOUCHER,
      title: { fr: 'Café offert' },
      description: null,
      alcohol_category: 'none',
      expires_at: null,
      min_age: 0,
      redeemable: true,
    },
    {
      id: SHOT,
      title: { fr: 'Shot offert' },
      description: null,
      alcohol_category: 'distilled',
      expires_at: '2026-12-20T12:00:00Z',
      min_age: 18,
      redeemable: false,
    },
  ],
  staff_objectives: [
    {
      id: OBJ,
      title: { fr: 'Premier entraînement' },
      kind: 'one_off',
      target: 1,
      progress: 0,
      level: 1,
    },
    {
      id: COUNTER,
      title: { fr: '5 entraînements' },
      kind: 'counter',
      target: 5,
      progress: 2,
      level: 1,
    },
  ],
  pending_claims: [
    { id: 'c1', title: { fr: 'Faire 20+ trois fois' }, expires_at: '2026-12-03T20:15:00Z' },
  ],
  ...over,
});
