import type { DeviceSession } from '@/lib/device/session';
import { bo } from '@/lib/text';

const MESSAGES = {
  not_enrolled: bo.device.notEnrolled,
  revoked: bo.device.revoked,
  suspended: bo.device.suspended,
  unavailable: bo.device.unavailable,
} as const;

/**
 * A staff tablet: locked until a staff member picks their name and enters their PIN
 * (task 4.10). Refused tablets only say why.
 */
export function DeviceScreen({ session }: { session: DeviceSession }) {
  if (session.status !== 'ready') {
    return (
      <p role="alert" className="max-w-md text-center text-lg">
        {MESSAGES[session.status]}
      </p>
    );
  }
  return (
    <section aria-label={bo.device.locked} className="flex w-full max-w-md flex-col gap-4">
      <p className="text-sm text-cream/70">{session.device.name}</p>
      <h1 className="text-2xl text-gold">{bo.device.locked}</h1>
      {session.staff.length === 0 ? (
        <p>{bo.device.noStaff}</p>
      ) : (
        <>
          <p>{bo.device.pickName}</p>
          <ul aria-label={bo.device.pickName} className="flex flex-col gap-2">
            {session.staff.map((s) => (
              <li key={s.id} className="rounded bg-black/40 px-4 py-3 text-lg">
                {s.name}
              </li>
            ))}
          </ul>
          <p className="text-sm text-cream/70">{bo.device.unlockSoon}</p>
        </>
      )}
    </section>
  );
}
