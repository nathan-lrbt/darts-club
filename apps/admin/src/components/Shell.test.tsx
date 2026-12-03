import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { bo } from '@/lib/text';

vi.mock('@/lib/auth/actions', () => ({ signOut: vi.fn() }));
const { AuthCard, Shell } = await import('./Shell');

describe('Shell', () => {
  it('shows staff their pages only', () => {
    render(
      <Shell role="staff" email="s@x.test" title="T">
        body
      </Shell>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'T' })).toBeDefined();
    expect(screen.getByRole('link', { name: bo.nav.scan })).toBeDefined();
    expect(screen.queryByRole('link', { name: bo.nav.settings })).toBeNull();
    expect(screen.getByText(bo.home.roleStaff)).toBeDefined();
    expect(screen.getByRole('button', { name: bo.signOut })).toBeDefined();
  });
  it('shows admins the admin pages', () => {
    render(
      <Shell role="admin" email="a@x.test" title="T">
        body
      </Shell>,
    );
    expect(screen.getByRole('link', { name: bo.nav.audit })).toBeDefined();
    expect(screen.getByText(bo.home.roleAdmin)).toBeDefined();
  });
  it('AuthCard frames the sign-in steps', () => {
    render(<AuthCard title="Step">x</AuthCard>);
    expect(screen.getByRole('heading', { level: 1, name: 'Step' })).toBeDefined();
  });
});
