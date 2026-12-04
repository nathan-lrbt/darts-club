import { localize, type LocalizedText } from '@dartclub/shared/content';
import { bo, fill } from '@/lib/text';

/** The player card as staff_player_card returns it (see its migration). */
export interface PlayerCard {
  player: {
    id: string;
    nickname: string | null;
    first_name: string;
    last_name: string;
    avatar_path: string | null;
    age: number;
  };
  checked_in: boolean;
  level: { position: number; name: LocalizedText } | null;
  statuses: LocalizedText[];
  vouchers: {
    id: string;
    title: LocalizedText;
    description: LocalizedText | null;
    alcohol_category: 'none' | 'fermented' | 'distilled';
    expires_at: string | null;
    min_age: number;
    redeemable: boolean;
  }[];
  staff_objectives: {
    id: string;
    title: LocalizedText;
    kind: 'one_off' | 'counter';
    target: number;
    progress: number;
    level: number;
  }[];
  pending_claims: { id: string; title: LocalizedText; expires_at: string }[];
  /** The player's bookings of the club day (added by the server after the card). */
  today_bookings?: {
    id: string;
    resource_name: string;
    starts_at: string;
    ends_at: string;
    party_size: number;
    status: 'confirmed' | 'arrived' | 'no_show';
  }[];
}

export type CardAction = 'check_in' | 'validate' | 'increment' | 'redeem';

/** What the screen shows after a scan or an action. */
export type CardResult =
  { ok: true; card: PlayerCard; notice?: string } | { ok: false; error: string; rescan: boolean };

/** The personal QR code format (see player_qr_token); anything else is not sent on. */
export const PLAYER_TOKEN = /^dcp1\.[0-9a-f-]{36}\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$/;
export const isPlayerToken = (value: unknown): value is string =>
  typeof value === 'string' && PLAYER_TOKEN.test(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

/** Back-office texts are in French; admin-entered texts fall back to French too. */
export const fr = (text: LocalizedText | null | undefined): string => localize(text, 'fr');

/** Errors after which the player must show a fresh code. */
const RESCAN = new Set(['invalid', 'expired']);

export function cardError(error: unknown, extra: Record<string, unknown> = {}): CardResult {
  const code = typeof error === 'string' ? error : 'generic';
  const messages = bo.scan.errors as Record<string, string>;
  const message =
    code === 'under_age'
      ? fill(bo.scan.errors.under_age, { min: String(extra.min_age ?? '') })
      : (messages[code] ?? bo.scan.errors.generic);
  return { ok: false, error: message, rescan: RESCAN.has(code) };
}

export const zurichDate = (iso: string): string =>
  new Intl.DateTimeFormat('fr-CH', { dateStyle: 'medium', timeZone: 'Europe/Zurich' }).format(
    new Date(iso),
  );

export const zurichTime = (iso: string): string =>
  new Intl.DateTimeFormat('fr-CH', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Zurich',
  }).format(new Date(iso));

/** What staff see after an action succeeds. */
export function noticeFor(action: CardAction, result: Record<string, unknown>): string {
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
