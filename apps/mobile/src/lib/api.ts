import { supabase } from './supabase';

export interface PlayerQrToken {
  token: string;
  expiresAt: Date;
}

/** The signed-in player's current QR token (valid about 2 minutes). */
export async function fetchPlayerQrToken(): Promise<PlayerQrToken> {
  const { data, error } = await supabase.rpc('player_qr_token');
  if (error) throw error;
  const result = data as { token: string; expires_at: string };
  return { token: result.token, expiresAt: new Date(result.expires_at) };
}

export type CheckInResult =
  | { ok: true; status: 'checked_in' | 'already_checked_in'; visit_day: string }
  | { ok: false; error: 'invalid' | 'expired' | 'closed' | 'rate_limited' };

/** Check in with the code scanned on the bar display. */
export async function checkIn(token: string): Promise<CheckInResult> {
  const { data, error } = await supabase.rpc('check_in', { p_token: token });
  if (error) throw error;
  return data as CheckInResult;
}

/** Whether the signed-in player is checked in on the current opening day. */
export async function fetchCheckInStatus(): Promise<{ checkedIn: boolean }> {
  const { data, error } = await supabase.rpc('my_check_in_status');
  if (error) throw error;
  return { checkedIn: (data as { checked_in: boolean }).checked_in };
}

export interface ResourceSummary {
  id: string;
  name: string;
  type: 'electronic_lane' | 'traditional_lane' | 'table';
}

/** The active lane or table behind a sticker code, or null if unknown. */
export async function fetchResourceByCode(code: string): Promise<ResourceSummary | null> {
  const { data, error } = await supabase
    .from('resources')
    .select('id, name, type')
    .eq('code', code)
    .maybeSingle();
  if (error) throw error;
  return (data as ResourceSummary | null) ?? null;
}
