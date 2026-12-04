import Link from 'next/link';
import { isRecentlyAuthenticated } from '@/lib/auth/code-check';
import { registerDisplay, revokeDisplay } from '@/lib/devices/actions';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { AddDisplayForm } from './AddDisplayForm';

interface DisplayDevice {
  id: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

const DONE: Record<string, { text: string; role: 'status' | 'alert' }> = {
  revoked: { text: bo.devices.revoked, role: 'status' },
  error: { text: bo.devices.error, role: 'alert' },
};

const when = (iso: string) =>
  new Intl.DateTimeFormat('fr-CH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Zurich',
  }).format(new Date(iso));

/** Bar screens: list, add (with pairing link) and revoke, after re-authentication. */
export async function DisplayDevices({ done }: { done?: string }) {
  const supabase = await createSupabaseServerClient();
  const fresh = await isRecentlyAuthenticated(supabase);
  const { data } = await supabase
    .from('display_devices')
    .select('id, name, created_at, last_seen_at, revoked_at')
    .order('created_at', { ascending: false });
  const devices = (data ?? []) as DisplayDevice[];
  const message = done ? DONE[done] : undefined;

  return (
    <section className="flex max-w-2xl flex-col gap-4" aria-label={bo.devices.displaysTitle}>
      <h2 className="text-lg">{bo.devices.displaysTitle}</h2>
      <p className="text-sm text-cream/80">{bo.devices.displaysIntro}</p>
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
        <p className="text-sm text-cream/70">{bo.devices.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {devices.map((d) => (
            <li
              key={d.id}
              aria-label={d.name}
              className="flex items-center justify-between gap-3 rounded bg-ink px-3 py-2"
            >
              <span className={d.revoked_at ? 'text-cream/50 line-through' : ''}>
                {d.name}{' '}
                <span className="text-xs text-cream/70 no-underline">
                  {[
                    fill(bo.devices.addedOn, { date: when(d.created_at) }),
                    d.revoked_at
                      ? fill(bo.devices.revokedOn, { date: when(d.revoked_at) })
                      : d.last_seen_at
                        ? fill(bo.devices.lastSeen, { date: when(d.last_seen_at) })
                        : bo.devices.neverSeen,
                  ].join(' · ')}
                </span>
              </span>
              {fresh && !d.revoked_at && (
                <form action={revokeDisplay}>
                  <input type="hidden" name="id" value={d.id} />
                  <button type="submit" className="cursor-pointer text-sm underline">
                    {bo.devices.revoke}
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {fresh ? (
        <AddDisplayForm action={registerDisplay} />
      ) : (
        <p className="text-sm">
          {bo.devices.needReauth}{' '}
          <Link href="/reauth?next=/devices" className="underline">
            {bo.security.confirm}
          </Link>
        </p>
      )}
    </section>
  );
}
