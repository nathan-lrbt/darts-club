import Link from 'next/link';
import { keepUnlocked, lockDevice, unlockDevice } from '@/lib/device/actions';
import type { DeviceSession } from '@/lib/device/session';
import { bo, fill } from '@/lib/text';
import { IdleLock } from './IdleLock';
import { LockScreen } from './LockScreen';

const MESSAGES = {
  not_enrolled: bo.device.notEnrolled,
  revoked: bo.device.revoked,
  suspended: bo.device.suspended,
  unavailable: bo.device.unavailable,
} as const;

/** Who unlocked the tablet, and the button to lock it again. */
export function UnlockedBar({ name }: { name: string }) {
  return (
    <div className="flex w-full max-w-md items-center justify-between gap-3">
      <p className="text-sm text-gold-light">{fill(bo.device.unlockedAs, { name })}</p>
      <form action={lockDevice}>
        <button type="submit" className="cursor-pointer text-sm underline">
          {bo.device.lock}
        </button>
      </form>
    </div>
  );
}

/**
 * A staff tablet: locked until a staff member picks their name and enters their PIN;
 * then the tablet home, which locks again after 60 seconds without activity. Refused
 * tablets only say why.
 */
export function DeviceScreen({ session }: { session: DeviceSession }) {
  if (session.status !== 'ready') {
    return (
      <p role="alert" className="max-w-md text-center text-lg">
        {MESSAGES[session.status]}
      </p>
    );
  }
  if (session.unlocked) {
    return (
      <IdleLock lock={lockDevice} keepAlive={keepUnlocked}>
        <section aria-label={bo.device.home} className="flex w-full max-w-md flex-col gap-6">
          <p className="text-sm text-cream/70">{session.device.name}</p>
          <UnlockedBar name={session.unlocked.name} />
          <Link
            href="/device/scan"
            className="rounded-lg bg-gold px-4 py-4 text-center text-lg font-semibold text-black"
          >
            {bo.device.scan}
          </Link>
          <Link
            href="/device/calendar"
            className="rounded-lg border border-gold px-4 py-4 text-center text-lg font-semibold text-gold"
          >
            {bo.calendar.title}
          </Link>
        </section>
      </IdleLock>
    );
  }
  return (
    <section aria-label={bo.device.locked} className="flex w-full max-w-md flex-col gap-4">
      <p className="text-sm text-cream/70">{session.device.name}</p>
      <h1 className="text-2xl text-gold">{bo.device.locked}</h1>
      {session.staff.length === 0 ? (
        <p>{bo.device.noStaff}</p>
      ) : (
        <LockScreen staff={session.staff} action={unlockDevice} />
      )}
    </section>
  );
}
