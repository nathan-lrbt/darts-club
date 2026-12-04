'use client';

import { useState, useTransition } from 'react';
import { actOnCard, openCard } from '@/lib/scan/actions';
import type { CardAction, PlayerCard } from '@/lib/scan/card';
import { bo } from '@/lib/text';
import { PlayerCardView } from './PlayerCardView';
import { QrScanner } from './QrScanner';

/**
 * Scan first: the camera opens at once; a player's code opens their card, where staff
 * act with the same scanned code. "Scan another player" starts over.
 */
export function ScanScreen({
  open = openCard,
  act = actOnCard,
  Scanner = QrScanner,
}: {
  open?: typeof openCard;
  /** null: a read-only card (staff tablets, for now). */
  act?: typeof actOnCard | null;
  Scanner?: typeof QrScanner;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [card, setCard] = useState<PlayerCard | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  const reset = (message: string | null = null) => {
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

  const onAction = (action: CardAction, id?: string) => {
    if (!token || !act) return;
    setNotice(null);
    setError(null);
    startTransition(async () => {
      const result = await act(token, action, id);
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
      {card && <PlayerCardView card={card} busy={busy} onAction={act ? onAction : undefined} />}
      {token && (
        <button type="button" onClick={() => reset()} className="cursor-pointer text-sm underline">
          {bo.scan.again}
        </button>
      )}
    </div>
  );
}
