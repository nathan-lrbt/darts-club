import { render, screen } from '@testing-library/react';
import { isValidElement, Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page, { DisplayWithConfig } from './page';

vi.mock('next/server', () => ({ connection: vi.fn(async () => undefined) }));
vi.mock('./CheckinDisplay', () => ({
  CheckinDisplay: ({ config }: { config: { url: string; publishableKey: string } }) => (
    <div data-testid="display" data-url={config.url} data-key={config.publishableKey} />
  ),
}));

describe('check-in display page', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('renders the display inside a Suspense boundary (request-time config)', () => {
    const element = Page();
    expect(isValidElement(element) && element.type).toBe(Suspense);
  });

  it('passes the runtime Supabase address and key to the display', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example.test');
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'pk');
    render(await DisplayWithConfig());
    const display = screen.getByTestId('display');
    expect(display.getAttribute('data-url')).toBe('https://db.example.test');
    expect(display.getAttribute('data-key')).toBe('pk');
  });

  it('falls back to empty values when unset', async () => {
    vi.stubEnv('SUPABASE_URL', undefined as unknown as string);
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', undefined as unknown as string);
    render(await DisplayWithConfig());
    expect(screen.getByTestId('display').getAttribute('data-url')).toBe('');
  });
});
