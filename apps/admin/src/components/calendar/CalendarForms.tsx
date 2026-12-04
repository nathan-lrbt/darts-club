'use client';

import { useActionState, useState, type ReactNode } from 'react';
import { input } from '@/components/config/ConfigForm';
import type { CalendarState } from '@/lib/calendar/actions';
import { hhmm } from '@/lib/calendar/time';
import { bo, fill } from '@/lib/text';

const c = bo.calendar;
const button =
  'cursor-pointer rounded-md bg-gold px-3 py-1 text-sm font-semibold text-black disabled:opacity-60';
const small =
  'cursor-pointer rounded border border-gold/60 px-2 py-0.5 text-xs text-gold disabled:opacity-60';

type Action = (state: CalendarState, form: FormData) => Promise<CalendarState>;

function Outcome({ state }: { state: CalendarState }) {
  if (state && 'error' in state) {
    return (
      <p role="alert" className="w-full text-sm text-[#e57368]">
        {state.error}
      </p>
    );
  }
  if (state && 'ok' in state) {
    return (
      <p role="status" className="w-full text-sm text-gold-light">
        {state.ok}
      </p>
    );
  }
  return null;
}

/** One button that runs a bound action (arrived, no-show, cancel, unblock). */
export function ActionButton({ action, label }: { action: Action; label: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="inline-flex flex-col">
      <button type="submit" disabled={pending} className={small}>
        {label}
      </button>
      {state && 'error' in state && (
        <span role="alert" className="text-xs text-[#e57368]">
          {state.error}
        </span>
      )}
    </form>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col text-xs">
      {label}
      {children}
    </label>
  );
}

export interface ResourceOption {
  id: string;
  name: string;
}

/** A phone or walk-in booking on the shown day. */
export function StaffBookingForm({
  action,
  day,
  resources,
}: {
  action: Action;
  day: string;
  resources: ResourceOption[];
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} aria-label={c.newBooking} className="flex flex-wrap items-end gap-2">
      <fieldset disabled={pending} className="contents">
        <input type="hidden" name="day" value={day} />
        <Field label={c.resource}>
          <select name="resource" className={input} required>
            {resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.start}>
          <input name="time" type="time" step={900} className={input} required />
        </Field>
        <Field label={c.minutes}>
          <input
            name="minutes"
            type="number"
            min={15}
            max={720}
            step={15}
            defaultValue={90}
            className={`${input} w-20`}
            required
          />
        </Field>
        <Field label={c.partySize}>
          <input
            name="party"
            type="number"
            min={1}
            max={40}
            defaultValue={2}
            className={`${input} w-16`}
            required
          />
        </Field>
        <Field label={c.guestName}>
          <input name="guest_name" maxLength={80} className={input} />
        </Field>
        <Field label={c.guestPhone}>
          <input name="guest_phone" type="tel" maxLength={20} className={input} />
        </Field>
        <Field label={c.member}>
          <input name="member" maxLength={80} className={input} />
        </Field>
        <Field label={c.note}>
          <input name="note" maxLength={200} className={input} />
        </Field>
        <button type="submit" className={button}>
          {c.book}
        </button>
      </fieldset>
      <Outcome state={state} />
    </form>
  );
}

const REASONS = ['maintenance', 'private_event', 'tournament', 'other'] as const;

/**
 * Blocks resources for a time range on the shown day. When bookings overlap, they
 * are listed with a button that sends the same block again and cancels them.
 */
export function BlockForm(props: { action: Action; day: string; resources: ResourceOption[] }) {
  // Changing the key starts the form again (after "keep the bookings").
  const [round, setRound] = useState(0);
  return <BlockFormRound key={round} {...props} onKeep={() => setRound((r) => r + 1)} />;
}

function BlockFormRound({
  action,
  day,
  resources,
  onKeep,
}: {
  action: Action;
  day: string;
  resources: ResourceOption[];
  onKeep: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const names = new Map(resources.map((r) => [r.id, r.name]));

  if (state && 'overlaps' in state) {
    const v = state.values;
    return (
      <form action={formAction} aria-label={c.newBlock} className="flex flex-col gap-2">
        <fieldset disabled={pending} className="contents">
          {Object.entries(v).flatMap(([name, value]) =>
            (Array.isArray(value) ? value : [value]).map((one) => (
              <input key={`${name}-${one}`} type="hidden" name={name} value={one} />
            )),
          )}
          <input type="hidden" name="cancel" value="on" />
          <p role="alert" className="text-sm text-[#e57368]">
            {fill(c.overlaps, { count: String(state.overlaps.length) })}
          </p>
          <ul className="text-sm">
            {state.overlaps.map((b) => (
              <li key={b.id}>
                {names.get(b.resource_id)} · {hhmm(b.starts_at)}–{hhmm(b.ends_at)} ·{' '}
                {fill(c.party, { count: String(b.party_size) })}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button type="submit" className={button}>
              {c.confirmBlock}
            </button>
            <button type="button" onClick={onKeep} className={small}>
              {c.keepBookings}
            </button>
          </div>
        </fieldset>
      </form>
    );
  }

  return (
    <form action={formAction} aria-label={c.newBlock} className="flex flex-wrap items-end gap-2">
      <fieldset disabled={pending} className="contents">
        <input type="hidden" name="day" value={day} />
        <fieldset className="flex flex-wrap gap-2 text-xs">
          <legend className="mb-1">{c.resources}</legend>
          {resources.map((r) => (
            <label key={r.id} className="flex items-center gap-1">
              <input type="checkbox" name="resources" value={r.id} />
              {r.name}
            </label>
          ))}
        </fieldset>
        <Field label={c.from}>
          <input name="from" type="time" step={900} className={input} required />
        </Field>
        <Field label={c.to}>
          <input name="to" type="time" step={900} className={input} required />
        </Field>
        <Field label={c.reason}>
          <select name="reason" className={input}>
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {c.reasons[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.note}>
          <input name="note" maxLength={200} className={input} />
        </Field>
        <button type="submit" className={button}>
          {c.blockSubmit}
        </button>
      </fieldset>
      <Outcome state={state} />
    </form>
  );
}
