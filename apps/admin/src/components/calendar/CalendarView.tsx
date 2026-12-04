import Link from 'next/link';
import {
  blockResources,
  removeBlock,
  setBookingStatus,
  staffBook,
  type CalendarState,
} from '@/lib/calendar/actions';
import {
  cell,
  loadCalendar,
  type CalendarBlock,
  type CalendarBooking,
  type CalendarData,
} from '@/lib/calendar/data';
import { addDays, hhmm, longDay, mondayOf, shortDay, zurichToday } from '@/lib/calendar/time';
import { supabaseEnv } from '@/lib/supabase/server';
import { bo, fill } from '@/lib/text';
import { ActionButton, BlockForm, StaffBookingForm } from './CalendarForms';
import { LiveRefresh } from './LiveRefresh';

const c = bo.calendar;
export type View = 'day' | 'week';

const link = 'rounded px-2 py-1 text-sm hover:bg-bottle-green';
const current = 'rounded bg-gold px-2 py-1 text-sm font-semibold text-black';

type Act = (state: CalendarState, form: FormData) => Promise<CalendarState>;

/** Where the calendar lives and what it acts with: the back-office, or a staff tablet. */
export interface CalendarMode {
  base: string;
  load: (from: string, count: number) => Promise<CalendarData>;
  book: Act;
  setStatus: (
    booking: string,
    status: string,
    state: CalendarState,
    form: FormData,
  ) => Promise<CalendarState>;
  block: Act;
  removeBlock: (block: string, state: CalendarState, form: FormData) => Promise<CalendarState>;
  /** Staff tablets: each change is confirmed with the PIN. */
  pin: boolean;
}

export const STAFF_CALENDAR: CalendarMode = {
  base: '/calendar',
  load: loadCalendar,
  book: staffBook,
  setStatus: setBookingStatus,
  block: blockResources,
  removeBlock,
  pin: false,
};

const href = (mode: CalendarMode, view: View, day: string) =>
  `${mode.base}?view=${view}&day=${day}`;

function BookingItem({
  b,
  actions,
  mode,
}: {
  b: CalendarBooking;
  actions: boolean;
  mode: CalendarMode;
}) {
  const tone = b.noShowCandidate
    ? 'border-[#e57368]'
    : b.status === 'arrived'
      ? 'border-gold'
      : 'border-cream/30';
  return (
    <li
      className={`flex flex-col gap-1 rounded border-l-4 bg-bottle-green/60 p-2 text-sm ${tone}`}
      data-testid={`booking-${b.id}`}
    >
      <span>
        {hhmm(b.starts_at)}–{hhmm(b.ends_at)} · <strong>{b.who}</strong>
        {b.guest && <span className="text-xs text-cream/70"> ({c.guest})</span>}
      </span>
      <span className="text-xs text-cream/80">
        {fill(c.party, { count: String(b.party_size) })}
        {b.phone && ` · ${b.phone}`}
        {b.note && ` · ${b.note}`}
      </span>
      <span className="text-xs text-gold-light">
        {b.noShowCandidate ? c.noShowCandidate : c.status[b.status]}
      </span>
      {actions && (b.status === 'confirmed' || b.status === 'no_show') && (
        <span className="flex flex-wrap gap-1">
          <ActionButton
            label={c.markArrived}
            action={mode.setStatus.bind(null, b.id, 'arrived')}
            pin={mode.pin}
          />
          {b.noShowCandidate && (
            <ActionButton
              label={c.markNoShow}
              action={mode.setStatus.bind(null, b.id, 'no_show')}
              pin={mode.pin}
            />
          )}
          {b.status === 'confirmed' && (
            <ActionButton
              label={c.cancel}
              action={mode.setStatus.bind(null, b.id, 'cancelled')}
              pin={mode.pin}
            />
          )}
        </span>
      )}
    </li>
  );
}

function BlockItem({
  k,
  actions,
  mode,
}: {
  k: CalendarBlock;
  actions: boolean;
  mode: CalendarMode;
}) {
  return (
    <li
      className="flex flex-col gap-1 rounded bg-black/60 p-2 text-sm text-cream/80"
      data-testid={`block-${k.id}`}
    >
      <span>
        {fill(c.blocked, { from: hhmm(k.starts_at), to: hhmm(k.ends_at) })} · {c.reasons[k.reason]}
      </span>
      {k.note && <span className="text-xs">{k.note}</span>}
      {actions && (
        <ActionButton
          label={c.removeBlock}
          action={mode.removeBlock.bind(null, k.id)}
          pin={mode.pin}
        />
      )}
    </li>
  );
}

function Cell({
  data,
  resourceId,
  day,
  actions,
  mode,
}: {
  data: CalendarData;
  resourceId: string;
  day: string;
  actions: boolean;
  mode: CalendarMode;
}) {
  const blocks = cell(data.blocks, resourceId, day);
  const bookings = cell(data.bookings, resourceId, day);
  return (
    <td className="min-w-44 border border-gold/20 p-1 align-top">
      <ul className="flex flex-col gap-1">
        {blocks.map((k) => (
          <BlockItem key={k.id} k={k} actions={actions} mode={mode} />
        ))}
        {bookings.map((b) => (
          <BookingItem key={b.id} b={b} actions={actions} mode={mode} />
        ))}
      </ul>
    </td>
  );
}

function Grid({ data, view, mode }: { data: CalendarData; view: View; mode: CalendarMode }) {
  if (data.resources.length === 0) return <p>{c.nothing}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="border-collapse text-left">
        <thead>
          <tr>
            {view === 'week' && <th className="p-1" />}
            {data.resources.map((r) => (
              <th key={r.id} scope="col" className="border border-gold/20 p-1 text-gold">
                {r.name}
                {!r.active && <span className="text-xs text-cream/60"> ({c.inactive})</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.days.map((day) => (
            <tr key={day}>
              {view === 'week' && (
                <th scope="row" className="border border-gold/20 p-1 align-top text-sm">
                  <Link href={href(mode, 'day', day)} className="underline">
                    {shortDay(day)}
                  </Link>
                </th>
              )}
              {data.resources.map((r) => (
                <Cell
                  key={r.id}
                  data={data}
                  resourceId={r.id}
                  day={day}
                  actions={view === 'day'}
                  mode={mode}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Staff calendar: resources as columns, bookings and blocks per club day, live.
 * The day view has the actions; the week view gives the overview.
 */
export async function CalendarView({
  view,
  day,
  mode = STAFF_CALENDAR,
}: {
  view: View;
  day: string;
  mode?: CalendarMode;
}) {
  const from = view === 'week' ? mondayOf(day) : day;
  const data = await mode.load(from, view === 'week' ? 7 : 1);
  const step = view === 'week' ? 7 : 1;
  const { url, key } = supabaseEnv();
  const options = data.resources.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name }));

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={c.title} className="flex flex-wrap items-center gap-2">
        <Link href={href(mode, 'day', day)} className={view === 'day' ? current : link}>
          {c.day}
        </Link>
        <Link href={href(mode, 'week', day)} className={view === 'week' ? current : link}>
          {c.week}
        </Link>
        <span className="mx-2 text-cream/40">|</span>
        <Link href={href(mode, view, addDays(day, -step))} className={link}>
          ← {c.previous}
        </Link>
        <Link href={href(mode, view, zurichToday())} className={link}>
          {c.today}
        </Link>
        <Link href={href(mode, view, addDays(day, step))} className={link}>
          {c.next} →
        </Link>
        <span className="ml-auto">
          <LiveRefresh url={url} publishableKey={key} />
        </span>
      </nav>
      <h2 className="text-lg">
        {view === 'week' ? `${shortDay(from)} – ${shortDay(addDays(from, 6))}` : longDay(day)}
      </h2>
      <Grid data={data} view={view} mode={mode} />
      {view === 'day' && options.length > 0 && (
        <>
          <section className="flex flex-col gap-2 rounded-md border border-gold/30 p-3">
            <h2 className="font-semibold">{c.newBooking}</h2>
            <StaffBookingForm action={mode.book} day={day} resources={options} pin={mode.pin} />
          </section>
          <section className="flex flex-col gap-2 rounded-md border border-gold/30 p-3">
            <h2 className="font-semibold">{c.newBlock}</h2>
            <BlockForm action={mode.block} day={day} resources={options} pin={mode.pin} />
          </section>
        </>
      )}
    </div>
  );
}
