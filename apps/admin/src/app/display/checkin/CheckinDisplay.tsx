'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { resources } from '@dartclub/shared/i18n';
import {
  deviceKeyStore,
  fetchCheckinToken,
  takeKeyFromLink,
  type CheckinTokenResult,
  type SupabasePublicConfig,
} from '@/lib/checkin-display';

export const OFFLINE_RETRY_MS = 10_000;
const MIN_REFRESH_MS = 5_000;

type State =
  | { status: 'starting' }
  | { status: 'pairing'; unregistered: boolean }
  | { status: 'ready'; token: string }
  | { status: 'offline' };

const fr = resources.fr.translation.display;
const en = resources.en.translation.display;

/** Both languages on one line: the bar screen is read by everyone. */
function Bilingual({ k }: { k: keyof typeof fr }) {
  return (
    <>
      <p className="text-2xl text-cream">{fr[k]}</p>
      <p className="text-lg text-cream/70">{en[k]}</p>
    </>
  );
}

export function CheckinDisplay({
  config,
  fetchToken = fetchCheckinToken,
}: {
  config: SupabasePublicConfig;
  fetchToken?: (config: SupabasePublicConfig, key: string) => Promise<CheckinTokenResult>;
}) {
  const [state, setState] = useState<State>({ status: 'starting' });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const key = deviceKeyStore.get();
    if (!key) {
      setState({ status: 'pairing', unregistered: false });
      return;
    }
    try {
      const result = await fetchToken(config, key);
      if (result.kind === 'unauthorized') {
        deviceKeyStore.clear();
        setState({ status: 'pairing', unregistered: true });
        return;
      }
      setState({ status: 'ready', token: result.token });
      const delay = Math.max(MIN_REFRESH_MS, result.expiresAt.getTime() - Date.now());
      timer.current = setTimeout(() => void load(), delay);
    } catch {
      // Never keep showing a code that may have expired: show the offline state.
      setState({ status: 'offline' });
      timer.current = setTimeout(() => void load(), OFFLINE_RETRY_MS);
    }
  }, [config, fetchToken]);

  useEffect(() => {
    // Opened from an admin's pairing link: pair at once.
    takeKeyFromLink();
    void load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const pair = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const key = new FormData(event.currentTarget).get('deviceKey');
    if (typeof key === 'string' && key.trim()) {
      deviceKeyStore.set(key);
      void load();
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-ink p-8 text-center">
      <h1 className="text-4xl font-bold tracking-widest text-gold">1205 DART CLUB</h1>
      {state.status === 'ready' && (
        <>
          <div
            className="rounded-2xl bg-white p-6"
            data-testid="checkin-qr"
            data-token={state.token}
          >
            <QRCodeSVG value={state.token} size={420} level="M" />
          </div>
          <Bilingual k="scan" />
        </>
      )}
      {state.status === 'offline' && <Bilingual k="offline" />}
      {state.status === 'pairing' && (
        <form onSubmit={pair} className="flex w-full max-w-md flex-col gap-4">
          {state.unregistered && <Bilingual k="unregistered" />}
          <h2 className="text-2xl text-gold">{fr.pairTitle}</h2>
          <p className="text-cream/80">{fr.pairHint}</p>
          <label className="flex flex-col gap-2 text-left text-cream">
            {fr.pairLabel}
            <input
              name="deviceKey"
              type="password"
              autoComplete="off"
              required
              className="rounded bg-white p-2 text-ink"
            />
          </label>
          <button type="submit" className="rounded bg-gold px-4 py-2 font-semibold text-ink">
            {fr.pairButton}
          </button>
        </form>
      )}
    </main>
  );
}
