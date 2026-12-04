'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { QRCodeSVG } from 'qrcode.react';
import type { enrollStaffDevice } from '@/lib/devices/actions';
import { bo, fill } from '@/lib/text';

const input =
  'w-full rounded-md border border-gold/40 bg-black px-3 py-2 text-cream outline-none focus:border-gold';
const button =
  'rounded-md bg-gold px-4 py-2 font-semibold text-black disabled:opacity-60 cursor-pointer';

const time = (iso: string) =>
  new Intl.DateTimeFormat('fr-CH', { timeStyle: 'short', timeZone: 'Europe/Zurich' }).format(
    new Date(iso),
  );

/** The tablet's pairing link: the code travels after "#", which browsers never send. */
export const staffPairingLink = (origin: string, code: string) =>
  `${origin}/device/pair#code=${code}`;

/** Adds a staff tablet, then shows its single-use pairing link and QR code, once. */
export function AddStaffDeviceForm({ action }: { action: typeof enrollStaffDevice }) {
  const d = bo.devices;
  const [state, formAction, pending] = useActionState(action, undefined);
  const created = state && 'created' in state ? state.created : null;
  const link = created ? staffPairingLink(window.location.origin, created.code) : '';

  return (
    <div className="flex flex-col gap-4">
      <form action={formAction} className="flex max-w-sm flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {d.staffName}
          <input name="name" required maxLength={40} className={input} />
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
          {d.staffAdd}
        </button>
      </form>
      {created && (
        <section
          aria-label={d.link}
          className="flex max-w-md flex-col gap-3 rounded-lg bg-black/30 p-4"
        >
          <p role="status" className="text-sm text-gold-light">
            {fill(d.staffCreated, { name: created.name, time: time(created.expiresAt) })}
          </p>
          <div className="self-start rounded-lg bg-white p-3">
            <QRCodeSVG value={link} size={220} level="M" />
          </div>
          <p className="text-sm">
            {d.link} :{' '}
            <a href={link} target="_blank" rel="noreferrer" className="break-all underline">
              {link}
            </a>
          </p>
          <p className="text-xs text-cream/70">{d.staffLinkOnce}</p>
        </section>
      )}
    </div>
  );
}
