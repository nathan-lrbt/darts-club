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

/** On a staff tablet, each change is confirmed with the acting member's PIN. */
function PinField() {
  return (
    <Field label={bo.device.confirmPin}>
      <input
        name="pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="\d{6}"
        maxLength={6}
        required
        className={`${input} w-24 tracking-[0.3em]`}
      />
    </Field>
  );
}

/**
 * One button that runs a bound action (arrived, no-show, cancel, unblock). With
 * `pin`, the button first asks for the PIN.
 */
export function ActionButton({
  action,
  label,
  pin = false,
}: {
  action: Action;
  label: string;
  pin?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [asking, setAsking] = useState(false);
  if (pin && !asking) {
    return (
      <span className="inline-flex flex-col">
        <button type="button" onClick={() => setAsking(true)} className={small}>
          {label}
        </button>
      </span>
    );
  }
  return (
    <form action={formAction} aria-label={label} className="inline-flex flex-col gap-1">
      {pin && <PinField />}
      <span className="inline-flex gap-1">
        <button type="submit" disabled={pending} className={small}>
          {pin ? bo.device.confirm : label}
        </button>
        {pin && (
          <button type="button" onClick={() => setAsking(false)} className={small}>
            {bo.device.cancel}
          </button>
        )}
      </span>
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

/**
 * useActionState, but a refused form keeps what was typed (React clears a form after
 * its action runs): its fields take the last values as defaults. Never the PIN.
 */
function useKeptForm(action: Action) {
  // A new round rebuilds the fields, so every one (a select too) takes its default.
  const [{ kept, round }, setKept] = useState({ kept: {} as Record<string, string>, round: 0 });
  const [state, formAction, pending] = useActionState(
    async (prev: CalendarState, form: FormData) => {
      const next = await action(prev, form);
      const values: Record<string, string> = {};
      if (next && 'error' in next) {
        form.forEach((value, key) => {
          if (key !== 'pin' && typeof value === 'string') values[key] = value;
        });
      }
      setKept((k) => ({ kept: values, round: k.round + 1 }));
      return next;
    },
    undefined,
  );
  return { state, formAction, pending, kept, round };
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
  pin = false,
}: {
  action: Action;
  day: string;
  resources: ResourceOption[];
  pin?: boolean;
}) {
  const { state, formAction, pending, kept, round } = useKeptForm(action);
  return (
    <form action={formAction} aria-label={c.newBooking} className="flex flex-wrap items-end gap-2">
      <fieldset key={round} disabled={pending} className="contents">
        <input type="hidden" name="day" value={day} />
        <Field label={c.resource}>
          <select name="resource" className={input} required defaultValue={kept.resource}>
            {resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.start}>
          <input
            name="time"
            type="time"
            step={900}
            className={input}
            required
            defaultValue={kept.time}
          />
        </Field>
        <Field label={c.minutes}>
          <input
            name="minutes"
            type="number"
            min={15}
            max={720}
            step={15}
            defaultValue={kept.minutes ?? 90}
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
            defaultValue={kept.party ?? 2}
            className={`${input} w-16`}
            required
          />
        </Field>
        <Field label={c.guestName}>
          <input
            name="guest_name"
            defaultValue={kept.guest_name}
            maxLength={80}
            className={input}
          />
        </Field>
        <Field label={c.guestPhone}>
          <input
            name="guest_phone"
            defaultValue={kept.guest_phone}
            type="tel"
            maxLength={20}
            className={input}
          />
        </Field>
        <Field label={c.member}>
          <input name="member" defaultValue={kept.member} maxLength={80} className={input} />
        </Field>
        <Field label={c.note}>
          <input name="note" defaultValue={kept.note} maxLength={200} className={input} />
        </Field>
        {pin && <PinField />}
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
export function BlockForm(props: {
  action: Action;
  day: string;
  resources: ResourceOption[];
  pin?: boolean;
}) {
  // Changing the key starts the form again (after "keep the bookings").
  const [round, setRound] = useState(0);
  return <BlockFormRound key={round} {...props} onKeep={() => setRound((r) => r + 1)} />;
}

function BlockFormRound({
  action,
  day,
  resources,
  onKeep,
  pin = false,
}: {
  action: Action;
  day: string;
  resources: ResourceOption[];
  onKeep: () => void;
  pin?: boolean;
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
          {pin && <PinField />}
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
        {pin && <PinField />}
        <button type="submit" className={button}>
          {c.blockSubmit}
        </button>
      </fieldset>
      <Outcome state={state} />
    </form>
  );
}
