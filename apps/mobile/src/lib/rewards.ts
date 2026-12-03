import type { LocalizedText } from '@dartclub/shared/content';
import { supabase } from './supabase';
import { formatDate } from './validation';

export interface WalletItem {
  id: string;
  title: LocalizedText;
  description: LocalizedText | null;
  badge_path: string | null;
  alcohol_category: 'none' | 'fermented' | 'distilled';
  granted_at: string;
  expires_at: string | null;
  redeemed_at: string | null;
  /** Under-age players: the first day the voucher can be used (YYYY-MM-DD). */
  available_from: string | null;
}

export interface Wallet {
  badges: WalletItem[];
  statuses: WalletItem[];
  available: WalletItem[];
  redeemed: WalletItem[];
  expired: WalletItem[];
}

export const rewardsApi = {
  async wallet(): Promise<Wallet> {
    const { data, error } = await supabase.rpc('my_wallet');
    if (error) throw error;
    return data as Wallet;
  },
};
export type RewardsApi = typeof rewardsApi;

/** The last valid day of a voucher: its expiry is the midnight that ends that day. */
export const lastValidDay = (expiresAt: string): string =>
  formatDate(new Date(new Date(expiresAt).getTime() - 1));

/** A calendar date (YYYY-MM-DD) as DD.MM.YYYY. */
export const formatDay = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number);
  return formatDate(new Date(y!, m! - 1, d!));
};
