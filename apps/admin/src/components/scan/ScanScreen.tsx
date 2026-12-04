'use client';

import { useState, useTransition } from 'react';
import { actOnCard, openCard } from '@/lib/scan/actions';
import type { CardAction, CardResult, PlayerCard } from '@/lib/scan/card';
import { bo } from '@/lib/text';
import { PlayerCardView } from './PlayerCardView';
import { QrScanner } from './QrScanner';

/** An action from the card; staff tablets also send the acting member's PIN. */
export type CardActFn = (
  token: string,
  action: CardAction,
  id?: string,
  pin?: string,
) => Promise<CardResult>;

const pinInput =
  'rounded-md border border-gold/40 bg-black px-3 py-2 text-center text-xl tracking-[0.4em] text-cream outline-none focus:border-gold';

/**
 * Scan first: the camera opens at once; a player's code opens their card, where staff
 * act with the same scanned code. "Scan another player" starts over.
 */
export function ScanScreen({
  open = openCard,
  act = actOnCard,
  Scanner = QrScanner,
  needsPin = false,
}: {
  open?: typeof openCard;
  /** null: a read-only card. */
  act?: CardActFn | null;
  Scanner?: typeof QrScanner;
  /** Staff tablets: each action is confirmed with the acting member's PIN. */
  needsPin?: boolean;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [card, setCard] = useState<PlayerCard | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const [asking, setAsking] = useState<{ action: CardAction; id?: string } | null>(null);

  const reset = (message: string | null = null) => {
    setAsking(null);
    setToken(null);
    setCard(null);
    setNotice(null);
    setError(message);
  };

  const onCode = (text: string) => {
    setToken(text);
    setError(null);
    startTransition(async () => {
      const result = await open(text);
      if (result.ok) setCard(result.card);
      else reset(result.error);
    });
  };

  const run = (action: CardAction, id?: string, pin?: string) => {
    if (!token || !act) return;
    setNotice(null);
    setError(null);
    startTransition(async () => {
      const result = await (pin === undefined
        ? act(token, action, id)
        : act(token, action, id, pin));
      if (result.ok) {
        setCard(result.card);
        setNotice(result.notice ?? null);
      } else if (result.rescan) {
        reset(result.error);
      } else {
        setError(result.error);
      }
    });
  };

  const onAction = (action: CardAction, id?: string) => {
    if (needsPin) {
      setError(null);
      setNotice(null);
      setAsking({ action, id });
    } else {
      run(action, id);
    }
  };

  const confirm = (form: FormData) => {
    if (!asking) return;
    setAsking(null);
    run(asking.action, asking.id, String(form.get('pin') ?? ''));
  };

  return (
    <div className="flex w-full flex-col items-center gap-4">
      {!token && <p className="max-w-md text-sm text-cream/80">{bo.scan.intro}</p>}
      {error && (
        <p role="alert" className="max-w-md text-sm text-[#e57368]">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="max-w-md text-sm text-gold-light">
          {notice}
        </p>
      )}
      {!token && <Scanner onCode={onCode} />}
      {token && !card && <p aria-busy>{bo.scan.loading}</p>}
      {asking && (
        <form action={confirm} aria-label={bo.device.confirmPin} className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            {bo.device.confirmPin}
            <input
              name="pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
              className={pinInput}
            />
          </label>
          <div className="flex gap-3">
            <button
              type="submit"
              className="cursor-pointer rounded bg-gold px-3 py-1.5 font-semibold text-black"
            >
              {bo.device.confirm}
            </button>
            <button
              type="button"
              className="cursor-pointer underline"
              onClick={() => setAsking(null)}
            >
              {bo.device.cancel}
            </button>
          </div>
        </form>
      )}
      {card && (
        <PlayerCardView
          card={card}
          busy={busy || asking !== null}
          onAction={act ? onAction : undefined}
        />
      )}
      {token && (
        <button type="button" onClick={() => reset()} className="cursor-pointer text-sm underline">
          {bo.scan.again}
        </button>
      )}
    </div>
  );
}
