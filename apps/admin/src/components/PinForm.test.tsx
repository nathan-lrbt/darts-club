import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PinState } from '@/lib/auth/security-actions';
import { bo } from '@/lib/text';
import { PinForm } from './PinForm';

const s = bo.security;

describe('PinForm', () => {
  it('sends the PIN twice and shows the outcome', async () => {
    const action = vi
      .fn<(state: PinState, form: FormData) => Promise<PinState>>()
      .mockResolvedValueOnce({ error: s.pinErrors.trivial_pin })
      .mockResolvedValueOnce({ ok: s.pinSaved });
    render(<PinForm action={action} />);
    const fill = () => {
      fireEvent.change(screen.getByLabelText(s.pinNew), { target: { value: '482915' } });
      fireEvent.change(screen.getByLabelText(s.pinConfirm), { target: { value: '482915' } });
      fireEvent.click(screen.getByRole('button', { name: s.pinSave }));
    };
    expect(screen.getByLabelText(s.pinNew).getAttribute('type')).toBe('password');
    fill();
    expect((await screen.findByRole('alert')).textContent).toBe(s.pinErrors.trivial_pin);
    expect(Object.fromEntries(action.mock.calls[0]![1])).toEqual({
      pin: '482915',
      confirm: '482915',
    });
    fill();
    expect((await screen.findByRole('status')).textContent).toBe(s.pinSaved);
  });
});
