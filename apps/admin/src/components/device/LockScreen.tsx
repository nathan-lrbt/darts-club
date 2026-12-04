'use client';

import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { unlockDevice } from '@/lib/device/actions';
import type { DeviceStaff } from '@/lib/device/session';
import { bo, fill } from '@/lib/text';

const nameButton =
  'cursor-pointer rounded-lg bg-black/40 px-4 py-3 text-left text-lg hover:bg-black/60';
const button =
  'cursor-pointer rounded-md bg-gold px-4 py-3 text-lg font-semibold text-black disabled:opacity-60';

/** Pick your name, then enter your PIN (React clears the form after each try). */
export function LockScreen({
  staff,
  action,
}: {
  staff: DeviceStaff[];
  action: typeof unlockDevice;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<DeviceStaff | null>(null);
  const [state, formAction, pending] = useActionState(action, undefined);
  const unlocked = state && 'unlocked' in state;
  useEffect(() => {
    if (unlocked) router.refresh();
  }, [unlocked, router]);

  if (!chosen) {
    return (
      <>
        <p>{bo.device.pickName}</p>
        <ul aria-label={bo.device.pickName} className="flex flex-col gap-2">
          {staff.map((s) => (
            <li key={s.id}>
              <button type="button" className={`${nameButton} w-full`} onClick={() => setChosen(s)}>
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      </>
    );
  }
  const label = fill(bo.device.pinFor, { name: chosen.name });
  return (
    <form action={formAction} aria-label={label} className="flex flex-col gap-3">
      <input type="hidden" name="staff" value={chosen.id} />
      <label className="flex flex-col gap-1">
        {label}
        <input
          name="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          className="rounded-md border border-gold/40 bg-black px-3 py-3 text-center text-2xl tracking-[0.5em] text-cream outline-none focus:border-gold"
        />
      </label>
      {state && 'error' in state && (
        <p role="alert" className="text-[#e57368]">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending || unlocked} className={button}>
        {bo.device.unlock}
      </button>
      <button type="button" className="cursor-pointer underline" onClick={() => setChosen(null)}>
        {bo.device.otherName}
      </button>
    </form>
  );
}
