import { act, renderHook, waitFor } from '@testing-library/react-native';
import { seenLevelKey, useLevelCelebration, type KeyValueStore } from '@/lib/levelCelebration';
import type { LoyaltyOverview } from '@/lib/loyalty';
import { overview } from './fixtures/loyalty';

function memoryStore(
  initial: Record<string, string> = {},
): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: jest.fn(async (k: string) => data.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => void data.set(k, v)),
  };
}

const atLevel2 = () => overview({ current_level_id: 'l2' });

describe('useLevelCelebration', () => {
  it('records the level on first load without celebrating', async () => {
    const store = memoryStore();
    const { result } = await renderHook(() => useLevelCelebration('u1', overview(), store));
    await waitFor(() => expect(store.data.get(seenLevelKey('u1'))).toBe('1'));
    expect(result.current.level).toBeNull();
  });

  it('celebrates a level reached since the last visit, once', async () => {
    const store = memoryStore({ [seenLevelKey('u1')]: '1' });
    const { result } = await renderHook(() => useLevelCelebration('u1', atLevel2(), store));
    await waitFor(() => expect(result.current.level?.position).toBe(2));
    expect(store.data.get(seenLevelKey('u1'))).toBe('2');
    await act(async () => result.current.dismiss());
    expect(result.current.level).toBeNull();
  });

  it('does nothing when the level is unchanged, without a user or an overview', async () => {
    const store = memoryStore({ [seenLevelKey('u1')]: '2' });
    const { result } = await renderHook(() => useLevelCelebration('u1', atLevel2(), store));
    await waitFor(() => expect(store.getItem).toHaveBeenCalled());
    expect(result.current.level).toBeNull();
    expect(store.setItem).not.toHaveBeenCalled();

    const other = memoryStore();
    await renderHook(() => useLevelCelebration(null, overview(), other));
    await renderHook(() => useLevelCelebration('u1', null, other));
    expect(other.getItem).not.toHaveBeenCalled();
  });

  it('ignores a load that finishes after unmounting', async () => {
    let resolve: (v: string) => void = () => {};
    const store = memoryStore();
    store.getItem = jest.fn(() => new Promise<string | null>((r) => (resolve = r)));
    const { unmount } = await renderHook(() => useLevelCelebration('u1', atLevel2(), store));
    await unmount();
    await act(async () => resolve('1'));
    expect(store.setItem).not.toHaveBeenCalled();
  });

  it('celebrate shows a level straight away and remembers it', async () => {
    const store = memoryStore({ [seenLevelKey('u1')]: '1' });
    const { result } = await renderHook(() =>
      useLevelCelebration('u1', null as LoyaltyOverview | null, store),
    );
    await act(async () => result.current.celebrate({ id: 'l2', position: 2, name: { fr: 'B' } }));
    expect(result.current.level?.id).toBe('l2');
    expect(store.data.get(seenLevelKey('u1'))).toBe('2');

    const anonymous = await renderHook(() => useLevelCelebration(null, null, store));
    await act(async () =>
      anonymous.result.current.celebrate({ id: 'l3', position: 3, name: { fr: 'C' } }),
    );
    expect(store.data.get(seenLevelKey('u1'))).toBe('2');
  });
});
