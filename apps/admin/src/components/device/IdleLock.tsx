'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { keepUnlocked, lockDevice } from '@/lib/device/actions';

export const IDLE_MS = 60_000;
/** How often activity extends the server's unlock window (it lasts 60 s). */
const KEEP_ALIVE_MS = 20_000;
const ACTIVITY = ['pointerdown', 'keydown', 'touchstart'] as const;

/**
 * Locks the tablet after 60 seconds without a touch or key: the data is hidden at once,
 * then the server forgets who unlocked it and the lock screen comes back. Activity keeps
 * the server's window open; if it has closed already, the tablet locks too.
 */
export function IdleLock({
  lock,
  keepAlive,
  children,
}: {
  lock: typeof lockDevice;
  keepAlive: typeof keepUnlocked;
  children: ReactNode;
}) {
  const [locked, setLocked] = useState(false);
  const last = useRef(Date.now());
  const lastPing = useRef(Date.now());

  useEffect(() => {
    const leave = () => {
      setLocked(true);
      void lock()
        .catch(() => undefined)
        .finally(() => window.location.assign('/device'));
    };
    const onActivity = () => {
      const now = Date.now();
      last.current = now;
      if (now - lastPing.current < KEEP_ALIVE_MS) return;
      lastPing.current = now;
      void keepAlive()
        .then((result) => {
          if (!result.unlocked) leave();
        })
        .catch(() => undefined);
    };
    for (const event of ACTIVITY) window.addEventListener(event, onActivity);
    const timer = window.setInterval(() => {
      if (Date.now() - last.current >= IDLE_MS) {
        window.clearInterval(timer);
        leave();
      }
    }, 1000);
    return () => {
      for (const event of ACTIVITY) window.removeEventListener(event, onActivity);
      window.clearInterval(timer);
    };
  }, [lock, keepAlive]);

  return locked ? null : <>{children}</>;
}
