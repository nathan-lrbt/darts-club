'use server';

import { requireStaff } from '@/lib/auth/access';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import {
  cardError,
  fr,
  isPlayerToken,
  isUuid,
  type CardAction,
  type CardResult,
  type PlayerCard,
} from './card';

type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type RpcResult = { ok?: boolean; error?: string; [key: string]: unknown } | null;

async function loadCard(supabase: Supabase, token: string, notice?: string): Promise<CardResult> {
  const { data, error } = await supabase.rpc('staff_player_card', { p_player_token: token });
  const result = data as (RpcResult & Partial<PlayerCard>) | null;
  if (error || !result) return cardError('generic');
  if (!result.ok) return cardError(result.error, result);
  const { ok: _ok, ...card } = result;
  const today = await supabase.rpc('staff_player_bookings_today', {
    p_player: (card as PlayerCard).player.id,
  });
  const withToday = {
    ...(card as PlayerCard),
    today_bookings: Array.isArray(today.data) ? (today.data as PlayerCard['today_bookings']) : [],
  };
  return { ok: true, card: withToday, ...(notice ? { notice } : {}) };
}

/**
 * Opens the player card for a scanned code. Staff only (checked here, then again by
 * the database, which also verifies the code's signature and age).
 */
export async function openCard(token: string): Promise<CardResult> {
  await requireStaff();
  if (!isPlayerToken(token)) return cardError('invalid');
  return loadCard(await createSupabaseServerClient(), token);
}

const CALLS: Record<CardAction, (token: string, id: string) => [string, Record<string, unknown>]> =
  {
    check_in: (token) => ['staff_check_in', { p_player_token: token }],
    validate: (token, id) => ['staff_validate', { p_player_token: token, p_objective: id }],
    increment: (token, id) => [
      'staff_increment',
      { p_player_token: token, p_objective: id, p_amount: 1 },
    ],
    redeem: (token, id) => ['redeem_reward', { p_player_token: token, p_player_reward: id }],
  };

function noticeFor(action: CardAction, result: Record<string, unknown>): string {
  const unlocked = result.level_unlocked as { name?: Parameters<typeof fr>[0] } | null | undefined;
  if (unlocked) return fill(bo.scan.card.levelUnlocked, { level: fr(unlocked.name) });
  if (action === 'check_in') return bo.scan.card.checkedInDone;
  if (action === 'redeem') return bo.scan.card.redeemed;
  if (result.completed === false) {
    return fill(bo.scan.card.counted, {
      progress: String(result.progress),
      target: String(result.target),
    });
  }
  return bo.scan.card.validated;
}

/**
 * One action from the card, with the same scanned code: the database checks it again,
 * so a code older than its validity needs a new scan. Returns the refreshed card.
 */
export async function actOnCard(token: string, action: CardAction, id = ''): Promise<CardResult> {
  await requireStaff();
  if (!isPlayerToken(token)) return cardError('invalid');
  if (!(action in CALLS) || (action !== 'check_in' && !isUuid(id))) return cardError('generic');

  const supabase = await createSupabaseServerClient();
  const [name, args] = CALLS[action](token, id);
  const { data, error } = await supabase.rpc(name, args);
  const result = data as RpcResult;
  if (error || !result) return cardError('generic');
  if (!result.ok) return cardError(result.error, result);
  return loadCard(supabase, token, noticeFor(action, result));
}
