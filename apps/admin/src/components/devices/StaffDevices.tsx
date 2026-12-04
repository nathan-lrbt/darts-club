import Link from 'next/link';
import { isRecentlyAuthenticated } from '@/lib/auth/code-check';
import { enrollStaffDevice, reactivateStaffDevice, revokeStaffDevice } from '@/lib/devices/actions';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { AddStaffDeviceForm } from './AddStaffDeviceForm';

interface StaffDevice {
  id: string;
  name: string;
  created_at: string;
  paired_at: string | null;
  pairing_expires_at: string | null;
  last_seen_at: string | null;
  suspended_at: string | null;
  revoked_at: string | null;
}

const DONE: Record<string, { text: string; role: 'status' | 'alert' }> = {
  staffRevoked: { text: bo.devices.staffRevoked, role: 'status' },
  reactivated: { text: bo.devices.reactivated, role: 'status' },
  error: { text: bo.devices.error, role: 'alert' },
};

const zurich = { timeZone: 'Europe/Zurich' } as const;
const when = (iso: string) =>
  new Intl.DateTimeFormat('fr-CH', { dateStyle: 'medium', timeStyle: 'short', ...zurich }).format(
    new Date(iso),
  );
const time = (iso: string) =>
  new Intl.DateTimeFormat('fr-CH', { timeStyle: 'short', ...zurich }).format(new Date(iso));

/** What an admin needs to know about a tablet, most important first. */
function describe(t: StaffDevice, now: number): string[] {
  const d = bo.devices;
  const parts = [fill(d.addedOn, { date: when(t.created_at) })];
  if (t.revoked_at) return [...parts, fill(d.staffRevokedOn, { date: when(t.revoked_at) })];
  if (t.suspended_at) parts.push(fill(d.suspendedOn, { date: when(t.suspended_at) }));
  if (!t.paired_at) {
    const open = t.pairing_expires_at && new Date(t.pairing_expires_at).getTime() > now;
    return [
      ...parts,
      open ? fill(d.waitingPairing, { time: time(t.pairing_expires_at!) }) : d.pairingExpired,
    ];
  }
  parts.push(fill(d.pairedOn, { date: when(t.paired_at) }));
  parts.push(t.last_seen_at ? fill(d.lastSeen, { date: when(t.last_seen_at) }) : d.neverSeen);
  return parts;
}

/** Staff tablets: list, add (single-use pairing link), revoke and re-activate. */
export async function StaffDevices({ done }: { done?: string }) {
  const d = bo.devices;
  const supabase = await createSupabaseServerClient();
  const fresh = await isRecentlyAuthenticated(supabase);
  const { data } = await supabase.rpc('admin_staff_devices');
  const devices = (data ?? []) as StaffDevice[];
  const message = done ? DONE[done] : undefined;
  const now = Date.now();

  return (
    <section className="flex max-w-2xl flex-col gap-4" aria-label={d.staffTitle}>
      <h2 className="text-lg">{d.staffTitle}</h2>
      <p className="text-sm text-cream/80">{d.staffIntro}</p>
      {message && (
        <p
          role={message.role}
          className={
            message.role === 'alert' ? 'text-sm text-[#e57368]' : 'text-sm text-gold-light'
          }
        >
          {message.text}
        </p>
      )}
      {devices.length === 0 ? (
        <p className="text-sm text-cream/70">{d.staffNone}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {devices.map((t) => (
            <li
              key={t.id}
              aria-label={t.name}
              className="flex items-center justify-between gap-3 rounded bg-ink px-3 py-2"
            >
              <span className={t.revoked_at ? 'text-cream/50 line-through' : ''}>
                {t.name}{' '}
                <span className="text-xs text-cream/70 no-underline">
                  {describe(t, now).join(' · ')}
                </span>
              </span>
              {fresh && !t.revoked_at && (
                <span className="flex gap-3">
                  {t.suspended_at && (
                    <form action={reactivateStaffDevice}>
                      <input type="hidden" name="id" value={t.id} />
                      <button type="submit" className="cursor-pointer text-sm underline">
                        {d.reactivate}
                      </button>
                    </form>
                  )}
                  <form action={revokeStaffDevice}>
                    <input type="hidden" name="id" value={t.id} />
                    <button type="submit" className="cursor-pointer text-sm underline">
                      {d.revoke}
                    </button>
                  </form>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {fresh ? (
        <AddStaffDeviceForm action={enrollStaffDevice} />
      ) : (
        <p className="text-sm">
          {d.staffNeedReauth}{' '}
          <Link href="/reauth?next=/devices" className="underline">
            {bo.security.confirm}
          </Link>
        </p>
      )}
    </section>
  );
}
