'use client';

import { fr, zurichDate, zurichTime, type CardAction, type PlayerCard } from '@/lib/scan/card';
import { bo, fill } from '@/lib/text';

const action =
  'cursor-pointer rounded bg-gold px-3 py-1.5 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-50';
const section = 'flex flex-col gap-2 rounded-lg bg-black/30 p-3';

/** The scanned player's card: identity, today, vouchers, objectives, witness requests. */
export function PlayerCardView({
  card,
  busy,
  onAction,
}: {
  card: PlayerCard;
  busy: boolean;
  /** Without it, the card is read-only: no action buttons. */
  onAction?: (action: CardAction, id?: string) => void;
}) {
  const { player } = card;
  const name = `${player.first_name} ${player.last_name}`;
  return (
    <article aria-label={player.nickname ?? name} className="flex w-full max-w-md flex-col gap-3">
      <header className="flex items-center gap-3">
        <div
          aria-hidden
          className="flex size-14 items-center justify-center rounded-full bg-bottle-green text-xl font-semibold text-gold"
        >
          {(player.nickname ?? player.first_name).slice(0, 1).toUpperCase()}
        </div>
        <div className="flex flex-col">
          <h2 className="text-xl text-gold">{player.nickname ?? name}</h2>
          <p className="text-sm text-cream/80">
            {player.nickname ? `${name} · ` : ''}
            {fill(bo.scan.card.age, { age: String(player.age) })}
            {card.level ? ` · ${fill(bo.scan.card.level, { level: fr(card.level.name) })}` : ''}
          </p>
          {card.statuses.length > 0 && (
            <p className="text-sm font-semibold text-gold-light">
              {card.statuses.map((s) => `★ ${fr(s)}`).join(' ')}
            </p>
          )}
        </div>
      </header>

      <section className={section} aria-label={bo.scan.card.checkIn}>
        {card.checked_in ? (
          <p className="text-sm text-gold-light">✓ {bo.scan.card.checkedIn}</p>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm">{bo.scan.card.notCheckedIn}</p>
            {onAction && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAction('check_in')}
                className={action}
              >
                {bo.scan.card.checkIn}
              </button>
            )}
          </div>
        )}
        <p className="text-xs text-cream/60">{bo.scan.card.bookings}</p>
      </section>

      <section className={section} aria-label={bo.scan.card.vouchers}>
        <h3 className="font-semibold">{bo.scan.card.vouchers}</h3>
        {card.vouchers.length === 0 && (
          <p className="text-sm text-cream/70">{bo.scan.card.noVouchers}</p>
        )}
        <ul className="flex flex-col gap-2">
          {card.vouchers.map((v) => (
            <li
              key={v.id}
              aria-label={fr(v.title)}
              className="flex items-center justify-between gap-2"
            >
              <div className="flex flex-col">
                <span>{fr(v.title)}</span>
                <span className="text-xs text-cream/70">
                  {[
                    v.min_age > 0 ? fill(bo.scan.card.minAge, { age: String(v.min_age) }) : null,
                    v.expires_at
                      ? fill(bo.scan.card.expires, { date: zurichDate(v.expires_at) })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              {onAction && (
                <button
                  type="button"
                  disabled={busy || !v.redeemable}
                  onClick={() => onAction('redeem', v.id)}
                  className={action}
                >
                  {bo.scan.card.redeem}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className={section} aria-label={bo.scan.card.objectives}>
        <h3 className="font-semibold">{bo.scan.card.objectives}</h3>
        {card.staff_objectives.length === 0 && (
          <p className="text-sm text-cream/70">{bo.scan.card.noObjectives}</p>
        )}
        <ul className="flex flex-col gap-2">
          {card.staff_objectives.map((o) => (
            <li
              key={o.id}
              aria-label={fr(o.title)}
              className="flex items-center justify-between gap-2"
            >
              <span>
                {fr(o.title)}
                {o.kind === 'counter' && (
                  <span className="ml-2 text-xs text-cream/70">
                    {fill(bo.scan.card.progress, {
                      progress: String(o.progress),
                      target: String(o.target),
                    })}
                  </span>
                )}
              </span>
              {onAction && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAction(o.kind === 'counter' ? 'increment' : 'validate', o.id)}
                  className={action}
                >
                  {o.kind === 'counter' ? bo.scan.card.addOne : bo.scan.card.validate}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {!!card.today_bookings?.length && (
        <section className={section} aria-label={bo.scan.card.today}>
          <h3 className="font-semibold">{bo.scan.card.today}</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {card.today_bookings.map((b) => (
              <li key={b.id}>
                {zurichTime(b.starts_at)}–{zurichTime(b.ends_at)} · {b.resource_name} ·{' '}
                {fill(bo.calendar.party, { count: String(b.party_size) })} ·{' '}
                <span className="text-xs text-cream/70">{bo.calendar.status[b.status]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {card.pending_claims.length > 0 && (
        <section className={section} aria-label={bo.scan.card.claims}>
          <h3 className="font-semibold">{bo.scan.card.claims}</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {card.pending_claims.map((c) => (
              <li key={c.id}>
                {fr(c.title)}{' '}
                <span className="text-xs text-cream/70">
                  {fill(bo.scan.card.claimUntil, { time: zurichTime(c.expires_at) })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
