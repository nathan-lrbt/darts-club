import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';
import { fakeSupabase, type FakeSupabase } from '@/test/fakes';
import { cardError, fr, isPlayerToken, isUuid, zurichDate, zurichTime } from './card';
import { COUNTER, OBJ, playerCard, TOKEN, VOUCHER } from './scan-fixtures';

const state = vi.hoisted(() => ({ supabase: null as unknown, requireStaff: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.supabase,
}));
vi.mock('@/lib/auth/access', () => ({ requireStaff: () => state.requireStaff() }));

const { openCard, actOnCard } = await import('./actions');

let sb: FakeSupabase;
let answers: Record<string, unknown>;
beforeEach(() => {
  sb = fakeSupabase();
  state.supabase = sb;
  state.requireStaff.mockReset().mockResolvedValue({ status: 'ready', role: 'staff' });
  answers = { staff_player_card: { ok: true, ...playerCard() } };
  sb.rpc.mockImplementation(async (name: string) => ({ data: answers[name] ?? null, error: null }));
});

describe('card helpers', () => {
  it('recognises player codes and ids', () => {
    expect(isPlayerToken(TOKEN)).toBe(true);
    expect(isPlayerToken('https://evil.test')).toBe(false);
    expect(isPlayerToken(42)).toBe(false);
    expect(isUuid(OBJ)).toBe(true);
    expect(isUuid('x')).toBe(false);
  });
  it('maps database errors to French messages', () => {
    expect(cardError('expired')).toEqual({
      ok: false,
      error: bo.scan.errors.expired,
      rescan: true,
    });
    expect(cardError('already_redeemed')).toMatchObject({ rescan: false });
    expect(cardError('under_age', { min_age: 18 })).toMatchObject({
      error: expect.stringContaining('18'),
    });
    expect(cardError('something_new')).toMatchObject({ error: bo.scan.errors.generic });
    expect(cardError(undefined)).toMatchObject({ error: bo.scan.errors.generic });
  });
  it('formats texts and times in French, Zurich time', () => {
    expect(fr({ fr: 'Café', en: 'Coffee' })).toBe('Café');
    expect(zurichTime('2026-12-03T20:15:00Z')).toBe('21:15');
    expect(zurichDate('2026-12-20T12:00:00Z')).toContain('2026');
  });
});

describe('openCard', () => {
  it('checks staff access, then loads the card', async () => {
    const result = await openCard(TOKEN);
    expect(state.requireStaff).toHaveBeenCalled();
    expect(sb.rpc).toHaveBeenCalledWith('staff_player_card', { p_player_token: TOKEN });
    expect(result).toEqual({ ok: true, card: { ...playerCard(), today_bookings: [] } });
  });
  it("adds the player's bookings of the club day", async () => {
    const today = [
      {
        id: 'b1',
        resource_name: 'T1',
        starts_at: '2026-12-04T18:00:00Z',
        ends_at: '2026-12-04T19:30:00Z',
        party_size: 4,
        status: 'confirmed',
      },
    ];
    answers.staff_player_bookings_today = today;
    const result = await openCard(TOKEN);
    expect(sb.rpc).toHaveBeenCalledWith('staff_player_bookings_today', {
      p_player: playerCard().player.id,
    });
    expect(result).toMatchObject({ ok: true, card: { today_bookings: today } });
  });
  it('refuses anything that is not a player code without calling the database', async () => {
    expect(await openCard('https://evil.test')).toMatchObject({ ok: false, rescan: true });
    expect(sb.rpc).not.toHaveBeenCalled();
  });
  it('reports refused codes and failures', async () => {
    answers.staff_player_card = { ok: false, error: 'expired' };
    expect(await openCard(TOKEN)).toMatchObject({ error: bo.scan.errors.expired, rescan: true });
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await openCard(TOKEN)).toMatchObject({ error: bo.scan.errors.generic, rescan: false });
  });
});

describe('actOnCard', () => {
  it('checks in, then shows the refreshed card', async () => {
    answers.staff_check_in = { ok: true, status: 'checked_in' };
    const result = await actOnCard(TOKEN, 'check_in');
    expect(sb.rpc).toHaveBeenNthCalledWith(1, 'staff_check_in', { p_player_token: TOKEN });
    expect(result).toMatchObject({ ok: true, notice: bo.scan.card.checkedInDone });
  });
  it('validates, adds to counters and redeems with the same code', async () => {
    answers.staff_validate = { ok: true, completed: true, level_unlocked: null };
    expect(await actOnCard(TOKEN, 'validate', OBJ)).toMatchObject({
      notice: bo.scan.card.validated,
    });
    expect(sb.rpc).toHaveBeenCalledWith('staff_validate', {
      p_player_token: TOKEN,
      p_objective: OBJ,
    });

    answers.staff_increment = { ok: true, completed: false, progress: 3, target: 5 };
    expect(await actOnCard(TOKEN, 'increment', COUNTER)).toMatchObject({ notice: 'Ajouté : 3/5.' });
    expect(sb.rpc).toHaveBeenCalledWith('staff_increment', {
      p_player_token: TOKEN,
      p_objective: COUNTER,
      p_amount: 1,
    });

    answers.redeem_reward = { ok: true };
    expect(await actOnCard(TOKEN, 'redeem', VOUCHER)).toMatchObject({
      notice: bo.scan.card.redeemed,
    });
    expect(sb.rpc).toHaveBeenCalledWith('redeem_reward', {
      p_player_token: TOKEN,
      p_player_reward: VOUCHER,
    });
  });
  it('announces a level unlocked by the validation', async () => {
    answers.staff_validate = {
      ok: true,
      completed: true,
      level_unlocked: { name: { fr: '02 Challenger' } },
    };
    expect(await actOnCard(TOKEN, 'validate', OBJ)).toMatchObject({
      notice: 'Niveau débloqué : 02 Challenger !',
    });
  });
  it('refuses bad input before calling the database', async () => {
    expect(await actOnCard('nope', 'check_in')).toMatchObject({ ok: false, rescan: true });
    expect(await actOnCard(TOKEN, 'validate', 'not-an-id')).toMatchObject({ ok: false });
    expect(await actOnCard(TOKEN, 'drop_table' as never, OBJ)).toMatchObject({ ok: false });
    expect(sb.rpc).not.toHaveBeenCalled();
  });
  it('reports what the database refuses, and failures', async () => {
    answers.redeem_reward = { ok: false, error: 'under_age', min_age: 18 };
    expect(await actOnCard(TOKEN, 'redeem', VOUCHER)).toMatchObject({
      ok: false,
      error: expect.stringContaining('18 ans'),
    });
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await actOnCard(TOKEN, 'check_in')).toMatchObject({ error: bo.scan.errors.generic });
  });
});
