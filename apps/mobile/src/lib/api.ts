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
