'use client';

import { useActionState } from 'react';
import { input } from '@/components/config/ConfigForm';
import type { PinState } from '@/lib/auth/security-actions';
import { bo } from '@/lib/text';

const s = bo.security;

/** Sets the staff member's PIN: typed twice, never shown. */
export function PinForm({
  action,
}: {
  action: (state: PinState, form: FormData) => Promise<PinState>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} aria-label={s.pinTitle} className="flex flex-wrap items-end gap-2">
      <fieldset disabled={pending} className="contents">
        {(['pin', 'confirm'] as const).map((name) => (
          <label key={name} className="flex flex-col text-xs">
            {name === 'pin' ? s.pinNew : s.pinConfirm}
            <input
              name={name}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              pattern="\d{6}"
              maxLength={6}
              required
              className={`${input} w-28 tracking-widest`}
            />
          </label>
        ))}
        <button
          type="submit"
          className="cursor-pointer rounded-md bg-gold px-3 py-1 text-sm font-semibold text-black disabled:opacity-60"
        >
          {s.pinSave}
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
