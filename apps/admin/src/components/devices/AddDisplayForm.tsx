'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { QRCodeSVG } from 'qrcode.react';
import type { registerDisplay } from '@/lib/devices/actions';
import { pairingLink } from '@/lib/checkin-display';
import { bo, fill } from '@/lib/text';

const input =
  'w-full rounded-md border border-gold/40 bg-black px-3 py-2 text-cream outline-none focus:border-gold';
const button =
  'rounded-md bg-gold px-4 py-2 font-semibold text-black disabled:opacity-60 cursor-pointer';

/** Adds a bar screen, then shows how to pair it: QR code, link and key, once. */
export function AddDisplayForm({ action }: { action: typeof registerDisplay }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const created = state && 'created' in state ? state.created : null;
  const link = created ? pairingLink(window.location.origin, created.key) : '';

  return (
    <div className="flex flex-col gap-4">
      <form action={formAction} className="flex max-w-sm flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {bo.devices.name}
          <input name="name" required maxLength={60} className={input} />
        </label>
        {state && 'error' in state && (
          <p role="alert" className="text-sm text-[#e57368]">
            {state.error}{' '}
            {state.needReauth && (
              <Link href="/reauth?next=/devices" className="underline">
                {bo.security.confirm}
              </Link>
            )}
          </p>
        )}
        <button type="submit" disabled={pending} className={button}>
          {bo.devices.add}
        </button>
      </form>
      {created && (
        <section
          aria-label={bo.devices.link}
          className="flex max-w-md flex-col gap-3 rounded-lg bg-black/30 p-4"
        >
          <p role="status" className="text-sm text-gold-light">
            {fill(bo.devices.created, { name: created.name })}
          </p>
          <div className="self-start rounded-lg bg-white p-3">
            <QRCodeSVG value={link} size={220} level="M" />
          </div>
          <p className="text-sm">
            {bo.devices.link} :{' '}
            <a href={link} target="_blank" rel="noreferrer" className="break-all underline">
              {link}
            </a>
          </p>
          <p className="text-sm">
            {bo.devices.key} : <code className="break-all">{created.key}</code>
          </p>
          <p className="text-xs text-cream/70">{bo.devices.keyOnce}</p>
        </section>
      )}
    </div>
  );
}
