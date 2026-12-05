import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';
import { ChallengeForm, EnrollForm, LoginForm, ReauthForm } from './forms';

vi.mock('next/script', () => ({ default: () => null }));

describe('LoginForm', () => {
  it('sends the fields to the action and shows its error', async () => {
    const action = vi.fn(async (_p: unknown, f: FormData) => ({ error: `no ${f.get('email')}` }));
    render(<LoginForm action={action} idle />);
    expect(screen.getByText(bo.signIn.idle)).toBeDefined();
    fireEvent.change(screen.getByLabelText(bo.signIn.email), { target: { value: 'a@b.test' } });
    fireEvent.change(screen.getByLabelText(bo.signIn.password), { target: { value: 'pw' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: bo.signIn.submit })));
    expect((await screen.findByRole('alert')).textContent).toBe('no a@b.test');
    expect(screen.queryByText(bo.signIn.idle)).toBeNull();
  });

  it('shows the CAPTCHA only when a site key is configured', () => {
    const action = vi.fn();
    const view = render(<LoginForm action={action} idle={false} />);
    expect(screen.queryByTestId('captcha')).toBeNull();
    view.rerender(<LoginForm action={action} idle={false} captchaSiteKey="0x4AAA" />);
    expect(screen.getByTestId('captcha')).toBeDefined();
  });
});

describe('ChallengeForm', () => {
  it('sends the only factor as a hidden field', async () => {
    const action = vi.fn(async (_p: unknown, f: FormData) => ({
      error: String(f.get('factorId')),
    }));
    render(<ChallengeForm action={action} factors={[{ id: 'f1', name: 'Phone' }]} />);
    expect(screen.queryByLabelText(bo.mfa.factor)).toBeNull();
    fireEvent.change(screen.getByLabelText(bo.mfa.code), { target: { value: '123456' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: bo.mfa.verify })));
    expect((await screen.findByRole('alert')).textContent).toBe('f1');
  });
  it('lets the user pick among several factors', () => {
    render(
      <ChallengeForm
        action={vi.fn()}
        factors={[
          { id: 'a', name: 'Phone' },
          { id: 'b', name: 'Tablet' },
        ]}
      />,
    );
    expect(screen.getByRole('option', { name: 'Tablet' })).toBeDefined();
  });
  it('copes with no factor at all', () => {
    const { container } = render(<ChallengeForm action={vi.fn()} factors={[]} />);
    expect((container.querySelector('input[name=factorId]') as HTMLInputElement).value).toBe('');
  });
});

describe('EnrollForm', () => {
  it('shows an error, then the QR code and the code form', async () => {
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ error: 'nope' })
      .mockResolvedValueOnce({ factorId: 'f1', qrCode: 'data:image/svg+xml;q', secret: 'SECRET' });
    const { container } = render(<EnrollForm begin={begin} action={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: bo.mfa.enrollStart }));
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
    const start = screen.getByRole('button', { name: bo.mfa.enrollStart }) as HTMLButtonElement;
    // The button is disabled until the first attempt has fully settled.
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(screen.getByText('SECRET')).toBeDefined());
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/svg+xml;q');
    expect((container.querySelector('input[name=factorId]') as HTMLInputElement).value).toBe('f1');
  });
});

describe('ReauthForm', () => {
  it('sends the password, factor, code and return path', async () => {
    const action = vi.fn(async (_p: unknown, f: FormData) => ({
      error: [f.get('password'), f.get('factorId'), f.get('code'), f.get('next')].join('|'),
    }));
    render(<ReauthForm action={action} factors={[{ id: 'f1', name: 'Phone' }]} next="/security" />);
    fireEvent.change(screen.getByLabelText(bo.signIn.password), { target: { value: 'pw' } });
    fireEvent.change(screen.getByLabelText(bo.mfa.code), { target: { value: '123456' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: bo.reauth.submit })));
    expect((await screen.findByRole('alert')).textContent).toBe('pw|f1|123456|/security');
  });

  it('carries the CAPTCHA when a site key is configured', () => {
    render(<ReauthForm action={vi.fn()} factors={[]} next="/" captchaSiteKey="0x4AAA" />);
    expect(screen.getByTestId('captcha')).toBeDefined();
  });
});

describe('EnrollForm labels', () => {
  it('can be worded for a backup app', () => {
    render(
      <EnrollForm begin={vi.fn()} action={vi.fn()} intro="Backup intro" startLabel="Add backup" />,
    );
    expect(screen.getByText('Backup intro')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Add backup' })).toBeDefined();
  });
});
