import { vi } from 'vitest';

/** A Supabase client double: each method is a mock with a harmless default. */
export function fakeSupabase() {
  return {
    rpc: vi.fn(async (_name: string) => ({ data: null as unknown, error: null as unknown })),
    auth: {
      getClaims: vi.fn(async () => ({ data: null as unknown, error: null })),
      signInWithPassword: vi.fn(async (_c: unknown) => ({ data: {}, error: null as unknown })),
      signOut: vi.fn(async (_o?: unknown) => ({ error: null })),
      mfa: {
        listFactors: vi.fn(async () => ({ data: { all: [], totp: [] } as unknown, error: null })),
        unenroll: vi.fn(async (_o: unknown) => ({ data: {}, error: null })),
        enroll: vi.fn(async (_o: unknown) => ({ data: null as unknown, error: null as unknown })),
        challenge: vi.fn(async (_o: unknown) => ({
          data: null as unknown,
          error: null as unknown,
        })),
        verify: vi.fn(async (_o: unknown) => ({ data: {}, error: null as unknown })),
      },
    },
  };
}
export type FakeSupabase = ReturnType<typeof fakeSupabase>;

/** A cookie store like the one next/headers returns. */
export function fakeCookies(initial: Record<string, string> = {}) {
  const jar = new Map(Object.entries(initial));
  return {
    jar,
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: vi.fn((name: string, value: string) => void jar.set(name, value)),
    delete: vi.fn((name: string) => void jar.delete(name)),
  };
}

/** next/navigation's redirect throws; this one records the target the same way. */
export class Redirect extends Error {
  constructor(public readonly path: string) {
    super(`redirect ${path}`);
  }
}
export const redirectMock = (path: string): never => {
  throw new Redirect(path);
};

export const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
