import { useCallback, useEffect, useState } from 'react';
import { currentLevel, type LoyaltyOverview, type UnlockedLevel } from './loyalty';
import { secureStorage } from './secureStorage';

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const seenLevelKey = (userId: string) => `dartclub.loyalty.seenLevel.${userId}`;

/**
 * Celebrates each new level once. The last level the player has seen is stored per
 * user; the first load only records it (nobody is congratulated for level 1), and a
 * higher level found later, even one unlocked in the background by a check-in, opens
 * the celebration. `celebrate` shows one straight away (from a claim result).
 */
export function useLevelCelebration(
  userId: string | null,
  overview: LoyaltyOverview | null,
  store: KeyValueStore = secureStorage,
) {
  const [level, setLevel] = useState<UnlockedLevel | null>(null);

  const remember = useCallback(
    async (position: number) => {
      if (userId) await store.setItem(seenLevelKey(userId), String(position));
    },
    [store, userId],
  );

  useEffect(() => {
    const current = overview && currentLevel(overview);
    if (!userId || !current) return;
    let cancelled = false;
    void (async () => {
      const seen = Number(await store.getItem(seenLevelKey(userId)));
      if (cancelled || seen === current.position) return;
      if (seen && seen < current.position) setLevel(current);
      await remember(current.position);
    })();
    return () => {
      cancelled = true;
    };
  }, [overview, remember, store, userId]);

  const celebrate = useCallback(
    (unlocked: UnlockedLevel) => {
      setLevel(unlocked);
      void remember(unlocked.position);
    },
    [remember],
  );

  return { level, celebrate, dismiss: () => setLevel(null) };
}
