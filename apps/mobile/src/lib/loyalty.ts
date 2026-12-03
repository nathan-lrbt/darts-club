import { localize, type LocalizedText } from '@dartclub/shared/content';
import type { AppLanguage } from '@dartclub/shared/time';
import { i18n, t } from './i18n';
import { supabase } from './supabase';

export type ObjectiveMode = 'automatic' | 'self_declared' | 'witnessed' | 'staff';

export interface Objective {
  id: string;
  position: number;
  title: LocalizedText;
  description: LocalizedText | null;
  kind: 'one_off' | 'counter';
  target: number;
  mode: ObjectiveMode;
  progress: number;
  completed: boolean;
  revoke_reason: string | null;
  pending_claim: { id: string; expires_at: string } | null;
}

export interface Level {
  id: string;
  position: number;
  name: LocalizedText;
  tagline: LocalizedText | null;
  unlock_threshold: number;
  unlocked: boolean;
  completed: number;
  objectives: Objective[];
}

export interface LoyaltyOverview {
  current_level_id: string | null;
  completed_total: number;
  objectives_total: number;
  self_declared_left: number;
  levels: Level[];
  next_objective: Objective | null;
}

export interface UnlockedLevel {
  id: string;
  position: number;
  name: LocalizedText;
}

export type ClaimResult =
  | {
      ok: true;
      completed: boolean;
      progress?: number;
      target?: number;
      level_unlocked?: UnlockedLevel | null;
    }
  | { ok: false; error: string };

export type WitnessRequestResult =
  { ok: true; claim_id: string; expires_at: string } | { ok: false; error: string };

export interface PendingClaim {
  claim_id: string;
  objective_id: string;
  title: LocalizedText;
  expires_at: string;
}

export type WitnessLookupResult =
  { ok: true; nickname: string | null; claims: PendingClaim[] } | { ok: false; error: string };

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const loyaltyApi = {
  overview: () => call<LoyaltyOverview>('my_loyalty'),
  claimSelfDeclared: (objectiveId: string) =>
    call<ClaimResult>('claim_self_declared', { p_objective: objectiveId }),
  requestWitness: (objectiveId: string) =>
    call<WitnessRequestResult>('request_witness', { p_objective: objectiveId }),
  witnessLookup: (playerToken: string) =>
    call<WitnessLookupResult>('witness_lookup', { p_player_token: playerToken }),
  witnessConfirm: (claimId: string) =>
    call<ClaimResult>('witness_confirm', { p_claim_id: claimId }),
};
export type LoyaltyApi = typeof loyaltyApi;

/** Admin-editable text in the app language (French fallback). */
export const tr = (text: LocalizedText | null | undefined): string =>
  localize(text, i18n.language as AppLanguage);

/** "Niveau 02 – Challenger" from position 2 and the name "02 Challenger". */
export function levelLabel(level: { position: number; name: LocalizedText }): string {
  const number = String(level.position).padStart(2, '0');
  const name = tr(level.name).replace(/^\d+\s*[-–.]?\s*/, '');
  return name ? t('loyalty.level', { number, name }) : t('loyalty.levelShort', { number });
}

export const currentLevel = (overview: LoyaltyOverview): Level | undefined =>
  overview.levels.find((l) => l.id === overview.current_level_id);

/** Local time (HH:MM) for a witness request deadline. */
export const timeOfDay = (iso: string): string => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Translated message for a refused claim (falls back to a generic message). */
export function claimErrorMessage(scope: 'loyalty' | 'witness', error: string): string {
  const key = `${scope}.errors.${error}`;
  return i18n.exists(key) ? t(key) : t(`${scope}.errors.generic`);
}
