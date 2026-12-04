import Link from 'next/link';
import { myFactors } from '@/lib/auth/access';
import { isRecentlyAuthenticated } from '@/lib/auth/code-check';
import {
  beginBackupEnrollment,
  removeFactor,
  setPin,
  verifyBackupCode,
} from '@/lib/auth/security-actions';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { EnrollForm } from './forms';
import { PinForm } from './PinForm';

const DONE: Record<string, string> = {
  added: bo.security.added,
  removed: bo.security.removed,
  last: bo.security.lastFactor,
};

type PinStatus = { has_pin: boolean; set_at: string | null; locked_until: string | null };

const time = (iso: string) =>
  new Intl.DateTimeFormat('fr-CH', { timeStyle: 'short', timeZone: 'Europe/Zurich' }).format(
    new Date(iso),
  );

const day = (iso: string) =>
  new Intl.DateTimeFormat('fr-CH', { dateStyle: 'medium', timeZone: 'Europe/Zurich' }).format(
    new Date(iso),
  );

/** Account security: authenticator apps, a backup app, removal after re-authentication. */
export async function SecurityPanel({ done }: { done?: string }) {
  const factors = await myFactors();
  const supabase = await createSupabaseServerClient();
  const fresh = await isRecentlyAuthenticated(supabase);
  const pin = ((await supabase.rpc('my_pin_status')).data ?? null) as PinStatus | null;
  const canRemove = fresh && factors.length > 1;
  return (
    <section className="flex max-w-xl flex-col gap-4">
      {done && DONE[done] && (
        <p role="status" className="text-sm text-gold-light">
          {DONE[done]}
        </p>
      )}
      <h2 className="text-lg">{bo.security.factorsTitle}</h2>
      <ul className="flex flex-col gap-2">
        {factors.map((f) => (
          <li key={f.id} className="flex items-center justify-between rounded bg-ink px-3 py-2">
            <span>
              {f.name}{' '}
              <span className="text-xs text-cream/70">
                {fill(bo.security.addedOn, { date: day(f.createdAt) })}
              </span>
            </span>
            {canRemove && (
              <form action={removeFactor}>
                <input type="hidden" name="factorId" value={f.id} />
                <button type="submit" className="cursor-pointer text-sm underline">
                  {bo.security.remove}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {fresh ? (
        <EnrollForm
          begin={beginBackupEnrollment}
          action={verifyBackupCode}
          intro={bo.security.backupIntro}
          startLabel={bo.security.addBackup}
        />
      ) : (
        <p className="text-sm">
          {bo.security.needReauth}{' '}
          <Link href="/reauth?next=/security" className="text-gold underline">
            {bo.security.confirm}
          </Link>
        </p>
      )}

      <h2 className="mt-4 text-lg">{bo.security.pinTitle}</h2>
      <p className="text-sm text-cream/80">{bo.security.pinIntro}</p>
      <p className="text-sm">
        {pin?.has_pin && pin.set_at
          ? fill(bo.security.pinSet, { date: day(pin.set_at) })
          : bo.security.pinNone}
      </p>
      {pin?.locked_until && (
        <p role="alert" className="text-sm text-[#e57368]">
          {fill(bo.security.pinLocked, { time: time(pin.locked_until) })}
        </p>
      )}
      {fresh ? (
        <PinForm action={setPin} />
      ) : (
        <p className="text-sm">
          {bo.security.pinNeedReauth}{' '}
          <Link href="/reauth?next=/security" className="text-gold underline">
            {bo.security.confirm}
          </Link>
        </p>
      )}
    </section>
  );
}
