import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { flush, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import type { ThemeMode } from '@tricigo/theme';

// Appearance is local. Keep the unrelated recurring-rides flag offline.
vi.mock('@tricigo/api', async importOriginal => ({
  ...await importOriginal<typeof import('@tricigo/api')>(),
  useFeatureFlag: () => false,
}));

const preference = '@tricigo/theme_mode';
const labels = {
  system: tr('profile.theme_auto'),
  light: tr('profile.theme_light'),
  dark: tr('profile.theme_dark'),
};

// Start a new screen and store with just the persisted value from the previous run.
async function openProfile(saved: string | null | Error | Promise<string>) {
  vi.resetModules();
  const { default: storage } = await import('@react-native-async-storage/async-storage');
  await storage.clear();
  if (typeof saved === 'string') await storage.setItem(preference, saved);
  const reads = vi.spyOn(storage, 'getItem');
  if (saved instanceof Error) reads.mockRejectedValueOnce(saved);
  if (saved instanceof Promise) reads.mockReturnValueOnce(saved);
  const { themeStore } = await import('@/stores/theme.store');
  expect(reads).toHaveBeenNthCalledWith(1, preference);
  const { useAuthStore } = await import('@/stores/auth.store');
  useAuthStore.setState({ user: null, isLoading: false });
  const { i18n, initI18n } = await import('@tricigo/i18n');
  if (!i18n.isInitialized) initI18n('es');
  const { default: ProfileScreen } = await import('../../../app/(tabs)/profile');
  const screen = await renderScreen(ProfileScreen);
  await flush();
  return { ...screen, themeStore, storage };
}

afterEach(() => {
  vi.restoreAllMocks();
});

function option(mode: ThemeMode) {
  const radios = document.querySelectorAll<HTMLElement>(`[role="radio"][aria-label="${labels[mode]}"]`);
  expect(radios).toHaveLength(1);
  return radios[0]!;
}

function expectSelected(mode: ThemeMode) {
  for (const choice of ['light', 'dark', 'system'] as const) {
    expect(option(choice).getAttribute('aria-checked')).toBe(String(mode === choice));
  }
}

it.each([
  { initial: 'dark', choice: 'light' },
  { initial: 'light', choice: 'dark' },
  { initial: 'dark', choice: 'system' },
] as const)('remembers $choice after switching from $initial in Profile', async ({ initial, choice }) => {
  const profile = await openProfile(initial);
  expectSelected(initial);
  const writes = vi.spyOn(profile.storage, 'setItem');
  await press(option(choice));
  await press(option(choice));
  expectSelected(choice);
  expect(profile.themeStore.getState().mode).toBe(choice);
  expect(writes.mock.calls.filter(([key]) => key === preference)).toEqual([[preference, choice]]);
  await profile.unmount();

  const reopened = await openProfile(await profile.storage.getItem(preference));
  expectSelected(choice);
  for (const scheme of ['dark', 'light'] as const) {
    await act(async () => reopened.themeStore.getState().setSystemScheme(scheme));
    expect(reopened.themeStore.getState().resolvedScheme).toBe(choice === 'system' ? scheme : choice);
    expectSelected(choice);
  }
  expect(await reopened.storage.getItem(preference)).toBe(choice);
});

it('recovers from a failed preference read and saves the next explicit choice', async () => {
  const profile = await openProfile(new Error('Storage unavailable'));
  expectSelected('system');
  await press(option('light'));
  await profile.unmount();
  await openProfile(await profile.storage.getItem(preference));
  expectSelected('light');
});

it('restores the previous choice when the startup read completes after the first render', async () => {
  let resolve!: (value: string) => void;
  const pending = new Promise<string>(done => { resolve = done; });
  await openProfile(pending);
  expectSelected('system');
  await act(async () => resolve('dark'));
  expectSelected('dark');
});
