import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Unmount rendered components between tests (Vitest globals are off).
afterEach(() => cleanup());

// `server-only` throws outside React Server Components; tests import server modules directly.
vi.mock('server-only', () => ({}));

// connection() needs a real request; elsewhere next/server stays real (the proxy tests use it).
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
