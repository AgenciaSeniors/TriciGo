import { beforeEach, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  getItem: vi.fn<() => Promise<string | null>>(),
  setItem: vi.fn<(key: string, value: string) => Promise<void>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));
vi.mock('react-native', () => ({ Appearance: { getColorScheme: () => 'dark' } }));

const key = '@tricigo/theme_mode';
beforeEach(() => {
  vi.resetModules();
  storage.getItem.mockReset();
  storage.setItem.mockReset().mockResolvedValue(undefined);
});

async function start() {
  let resolve!: (value: string | null) => void;
  const read = new Promise<string | null>((done) => {
    resolve = done;
  });
  storage.getItem.mockReturnValue(read);
  const { themeStore, setThemeMode } = await import('../theme.store');
  expect(storage.getItem).toHaveBeenCalledExactlyOnceWith(key);
  expect(themeStore.getState()).toMatchObject({ mode: 'system', resolvedScheme: 'dark' });
  return {
    themeStore,
    setThemeMode,
    finish: async (value: string | null) => {
      resolve(value);
      await read;
    },
  };
}

it.each(['light', 'dark'] as const)(
  'keeps an explicit %s when an older preference arrives',
  async (mode) => {
    const { themeStore, setThemeMode, finish } = await start();
    setThemeMode(mode);
    const listener = vi.fn();
    const unsubscribe = themeStore.subscribe(listener);
    await finish(mode === 'light' ? 'dark' : 'light');
    unsubscribe();
    expect(themeStore.getState()).toMatchObject({ mode, resolvedScheme: mode });
    expect(listener).not.toHaveBeenCalled();
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(key, mode);
  },
);

it('keeps an explicit return to automatic even though it matches the startup default', async () => {
  const { themeStore, setThemeMode, finish } = await start();
  setThemeMode('light');
  setThemeMode('system');
  await finish('dark');
  expect(themeStore.getState().mode).toBe('system');
  expect(storage.setItem.mock.calls).toEqual([
    [key, 'light'],
    [key, 'system'],
  ]);
});

it('keeps the current choice in memory if its write fails while restoring', async () => {
  const { themeStore, setThemeMode, finish } = await start();
  storage.setItem.mockRejectedValueOnce(new Error('Storage unavailable'));
  setThemeMode('dark');
  await finish('light');
  expect(themeStore.getState().mode).toBe('dark');
  expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(key, 'dark');
});

it.each(['dark', 'light', 'system', 'unknown', null])(
  'restores %s without an explicit choice',
  async (stored) => {
    const { themeStore, finish } = await start();
    await finish(stored);
    expect(themeStore.getState().mode).toBe(
      stored === 'light' || stored === 'dark' ? stored : 'system',
    );
    expect(storage.setItem).not.toHaveBeenCalled();
  },
);

it('still follows the phone if the initial read fails', async () => {
  storage.getItem.mockRejectedValueOnce(new Error('Storage unavailable'));
  const { themeStore } = await import('../theme.store');
  expect(themeStore.getState()).toMatchObject({ mode: 'system', resolvedScheme: 'dark' });
  expect(storage.setItem).not.toHaveBeenCalled();
});
