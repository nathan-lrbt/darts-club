import { clearException, setException, setWeekday } from '@/lib/config/actions';
import { hhmm } from '@/lib/config/values';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { bo } from '@/lib/text';
import { ConfigForm, input } from './ConfigForm';

const c = bo.config;

interface Hours {
  weekday: number;
  opens: string;
  closes: string;
}
interface Exception {
  day: string;
  closed: boolean;
  opens: string | null;
  closes: string | null;
  note: { fr: string; en?: string } | null;
}

/** Today in Geneva, as YYYY-MM-DD. */
export const zurichToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(now);

const longDate = (day: string) =>
  new Intl.DateTimeFormat('fr-CH', { dateStyle: 'full', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

function RangeFields({ ranges, count, label }: { ranges: Hours[]; count: number; label: string }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="flex items-center gap-1">
          <input
            type="time"
            name={`opens_${i}`}
            defaultValue={ranges[i] ? hhmm(ranges[i].opens) : ''}
            aria-label={`${label} ${c.opens} ${i + 1}`}
            className={input}
          />
          –
          <input
            type="time"
            name={`closes_${i}`}
            defaultValue={ranges[i] ? hhmm(ranges[i].closes) : ''}
            aria-label={`${label} ${c.closes} ${i + 1}`}
            className={input}
          />
        </span>
      ))}
    </>
  );
}

/** Weekly opening hours, and dated closures or special hours from today on. */
export async function HoursPanel() {
  const supabase = await createSupabaseServerClient();
  const [{ data: hours }, { data: exceptions }] = await Promise.all([
    supabase.from('opening_hours').select('weekday, opens, closes').order('weekday').order('opens'),
    supabase
      .from('opening_exceptions')
      .select('day, closed, opens, closes, note')
      .gte('day', zurichToday())
      .order('day')
      .order('opens'),
  ]);
  const week = (hours ?? []) as Hours[];
  const days = new Map<string, Exception[]>();
  for (const e of (exceptions ?? []) as Exception[])
    days.set(e.day, [...(days.get(e.day) ?? []), e]);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <section aria-label={c.weekTitle} className="flex flex-col gap-2">
        <h2 className="text-lg text-gold">{c.weekTitle}</h2>
        <p className="text-sm text-cream/80">{c.hoursIntro}</p>
        {c.weekdays.map((name, i) => {
          const ranges = week.filter((h) => h.weekday === i + 1);
          return (
            <div key={name} className="flex flex-col gap-1 rounded bg-ink px-3 py-2">
              <p className="text-sm">
                {name}
                {ranges.length === 0 && <span className="text-cream/60"> · {c.closedDay}</span>}
              </p>
              <ConfigForm action={setWeekday.bind(null, i + 1)} label={name}>
                <RangeFields ranges={ranges} count={3} label={name} />
              </ConfigForm>
            </div>
          );
        })}
      </section>

      <section aria-label={c.exceptionsTitle} className="flex flex-col gap-2">
        <h2 className="text-lg text-gold">{c.exceptionsTitle}</h2>
        {days.size === 0 ? (
          <p className="text-sm text-cream/70">{c.exceptionsNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {[...days].map(([day, rows]) => (
              <li
                key={day}
                aria-label={day}
                className="flex flex-col gap-1 rounded bg-ink px-3 py-2"
              >
                <p className="text-sm">
                  {longDate(day)} ·{' '}
                  {rows[0]!.closed
                    ? c.closedDay
                    : rows.map((r) => `${hhmm(r.opens!)} – ${hhmm(r.closes!)}`).join(', ')}
                  {rows[0]!.note && <span className="text-cream/70"> · {rows[0]!.note.fr}</span>}
                </p>
                <ConfigForm action={clearException} label={`${c.remove} ${day}`} submit={c.remove}>
                  <input type="hidden" name="day" value={day} />
                </ConfigForm>
              </li>
            ))}
          </ul>
        )}
        <ConfigForm action={setException} label={c.addException} submit={c.addException}>
          <label className="flex flex-col text-xs">
            {c.day}
            <input type="date" name="day" required min={zurichToday()} className={input} />
          </label>
          <label className="flex items-center gap-1 self-center text-sm">
            <input type="checkbox" name="closed" defaultChecked />
            {c.closedAllDay}
          </label>
          <RangeFields ranges={[]} count={2} label={c.day} />
          <label className="flex w-full flex-col text-xs">
            {c.noteFr}
            <input name="note_fr" maxLength={120} className={input} />
          </label>
          <label className="flex w-full flex-col text-xs">
            {c.noteEn}
            <input name="note_en" maxLength={120} className={input} />
          </label>
        </ConfigForm>
      </section>
    </div>
  );
}
