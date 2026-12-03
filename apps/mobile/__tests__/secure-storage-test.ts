import * as SecureStore from 'expo-secure-store';
import { CHUNK_SIZE, secureStorage } from '@/lib/secureStorage';

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

describe('secureStorage', () => {
  beforeEach(() => store.clear());

  it('round-trips a small value', async () => {
    await secureStorage.setItem('sb-session', 'hello');
    expect(await secureStorage.getItem('sb-session')).toBe('hello');
  });

  it('splits large values into chunks under the SecureStore limit', async () => {
    const big = 'x'.repeat(CHUNK_SIZE * 2 + 10);
    await secureStorage.setItem('sb-session', big);
    expect(store.get('sb-session.chunks')).toBe('3');
    for (const [k, v] of store)
      if (k !== 'sb-session.chunks') expect(v.length).toBeLessThanOrEqual(CHUNK_SIZE);
    expect(await secureStorage.getItem('sb-session')).toBe(big);
  });

  it('stores an empty string as one empty chunk', async () => {
    await secureStorage.setItem('k', '');
    expect(await secureStorage.getItem('k')).toBe('');
  });

  it('removes every chunk, and replaces old chunks on write', async () => {
    await secureStorage.setItem('sb-session', 'y'.repeat(CHUNK_SIZE * 3));
    await secureStorage.setItem('sb-session', 'short');
    expect(store.size).toBe(2);
    await secureStorage.removeItem('sb-session');
    expect(store.size).toBe(0);
    expect(await secureStorage.getItem('sb-session')).toBeNull();
  });

  it('treats an incomplete write as missing', async () => {
    await secureStorage.setItem('sb-session', 'z'.repeat(CHUNK_SIZE + 1));
    store.delete('sb-session.1');
    expect(await secureStorage.getItem('sb-session')).toBeNull();
  });
});
