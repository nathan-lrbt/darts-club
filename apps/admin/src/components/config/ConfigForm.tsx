'use client';

import { useActionState, type ReactNode } from 'react';
import type { ConfigState } from '@/lib/config/actions';
import { bo } from '@/lib/text';

export const input =
  'rounded-md border border-gold/40 bg-black px-2 py-1 text-cream outline-none focus:border-gold disabled:opacity-60';
const button =
  'cursor-pointer rounded-md bg-gold px-3 py-1 text-sm font-semibold text-black disabled:opacity-60';

/**
 * A configuration form: sends its fields to a server action and shows the outcome
 * next to it. Fields are disabled while the change is being saved.
 */
export function ConfigForm({
  action,
  label,
  submit = bo.config.save,
  children,
}: {
  action: (state: ConfigState, form: FormData) => Promise<ConfigState>;
  label: string;
  submit?: string;
  children?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} aria-label={label} className="flex flex-wrap items-end gap-2">
      <fieldset disabled={pending} className="contents">
        {children}
        <button type="submit" className={button}>
          {submit}
        </button>
      </fieldset>
      {state && 'error' in state && (
        <p role="alert" className="w-full text-sm text-[#e57368]">
          {state.error}
        </p>
      )}
      {state && 'ok' in state && (
        <p role="status" className="w-full text-sm text-gold-light">
          {state.ok}
        </p>
      )}
    </form>
  );
}
