'use client';

import { useEffect, useRef, useState } from 'react';
import type { pairDevice } from '@/lib/device/actions';
import { bo } from '@/lib/text';

/**
 * Reads the pairing code after "#" (never sent to servers), removes it from the address
 * bar, then pairs once (React runs effects twice in development).
 */
export function PairDevice({ action }: { action: typeof pairDevice }) {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = new URLSearchParams(window.location.hash.slice(1)).get('code') ?? '';
    window.history.replaceState(null, '', window.location.pathname);
    action(code)
      .then((result) => {
        if ('paired' in result) window.location.replace('/device');
        else setError(result.error);
      })
      .catch(() => setError(bo.device.unavailable));
  }, [action]);
  return error ? (
    <p role="alert" className="max-w-md text-center text-lg">
      {error}
    </p>
  ) : (
    <p role="status">{bo.device.pairing}</p>
  );
}
