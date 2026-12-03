import { afterEach, describe, expect, it, vi } from 'vitest';

type Adapter = {
  getAll: () => unknown;
  setAll: (l: { name: string; value: string; options?: object }[]) => void;
};
const state = vi.hoisted(() => ({ adapter: null as unknown as Adapter, set: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [{ name: 'a', value: '1' }], set: state.set }),
}));
vi.mock('@supabase/ssr', () => ({
  createServerClient: (url: string, key: string, o: { cookies: Adapter }) => {
    state.adapter = o.cookies;
    return { url, key };
  },
}));

const { createSupabaseServerClient, supabaseEnv } = await import('./server');

afterEach(() => vi.unstubAllEnvs());

describe('server Supabase client', () => {
  it('needs both settings', () => {
    vi.stubEnv('SUPABASE_URL', '');
    expect(() => supabaseEnv()).toThrow(/must be set/);
  });
  it('uses the request cookies, and tolerates read-only cookie stores', async () => {
    vi.stubEnv('SUPABASE_URL', 'http://x');
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'pk');
    expect(await createSupabaseServerClient()).toEqual({ url: 'http://x', key: 'pk' });
    expect(state.adapter.getAll()).toEqual([{ name: 'a', value: '1' }]);
    state.adapter.setAll([{ name: 'b', value: '2', options: { path: '/' } }]);
    expect(state.set).toHaveBeenCalledWith('b', '2', { path: '/' });
    state.set.mockImplementationOnce(() => {
      throw new Error('read-only');
    });
    expect(() => state.adapter.setAll([{ name: 'c', value: '3' }])).not.toThrow();
  });
});
