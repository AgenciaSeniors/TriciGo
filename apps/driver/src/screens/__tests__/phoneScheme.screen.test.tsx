// ============================================================
// The driver's map follows the phone's theme while the app stays light (TG-8).
//
// The app is always light (TG-358): the layout forces it through NativeWind, and
// from then on React Native reports the forced scheme as if it were the phone's.
// So `useColorScheme()` answers "light" on every phone, and a map that asked it
// would never be dark.
//
// Runs the theme store for real over a phone made up in support/phoneAppearance:
// NativeWind's own code, and an Appearance that answers like React Native 0.83.
// ============================================================

import { act, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Scheme = 'light' | 'dark';

let shown: { map: Scheme; app: string[] };

// Every test is a new start of the app: the store reads the phone when it loads. doMock and
// not mock: a reset of the modules keeps what a mock already returned, so from the second
// test on the app would run over the phone of the first one.
beforeEach(() => {
  vi.resetModules();
  vi.doMock('react-native', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ...(await import('./support/phoneAppearance')).reactNative,
  }));
  vi.doMock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  shown = { map: 'light', app: [] };
});
afterEach(() => {
  vi.useRealTimers();
});

/** Opens the app on a phone with this theme, with the theme sync of app/_layout.tsx. */
async function openApp(system: Scheme) {
  const phone = await import('./support/phoneAppearance');
  phone.startPhone(system);
  const store = await import('@/stores/theme.store');
  const nativewind = await import('nativewind');
  const reactNative = await import('react-native');

  function Layout() {
    const scheme = store.useThemeStore((s) => s.resolvedScheme);
    const { setColorScheme } = nativewind.useColorScheme();
    store.useSystemThemeSync();
    useEffect(() => { setColorScheme(scheme); }, [scheme, setColorScheme]);
    return null;
  }
  function Screens() {
    shown.map = store.usePhoneScheme();
    // What a card, a title or the home sheet would be drawn with, in every render.
    shown.app.push(nativewind.useColorScheme().colorScheme ?? '', String(reactNative.useColorScheme()));
    return null;
  }
  await renderScreen(() => <><Layout /><Screens /></>);
  await settle();
  shown.app = [];
  return phone;
}

/** Lets the phone and the app finish what they are doing. */
async function settle(ms = 5_000) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

describe('the theme of the driver map', () => {
  it.each<Scheme>(['light', 'dark'])('is the phone’s when the app opens on a %s phone, and the app is light', async (system) => {
    const phone = await openApp(system);
    expect(shown.map).toBe(system);
    expect(phone.schemes()).toEqual({ reactNative: 'light', nativewind: 'light' });
  });

  it.each<[Scheme, Scheme]>([['light', 'dark'], ['dark', 'light']])(
    'goes from %s to %s when it is changed in the quick settings, over the open app',
    async (before, after) => {
      const phone = await openApp(before);

      phone.changePhone(after);
      await settle();
      await act(async () => phone.windowGetsFocus());
      await settle();

      expect(shown.map).toBe(after);
      expect(phone.schemes()).toEqual({ reactNative: 'light', nativewind: 'light' });
    },
  );

  it('changes when the driver comes back to the app after sunset, and again after dawn', async () => {
    const phone = await openApp('light');
    for (const now of ['dark', 'light'] as const) {
      phone.changePhone(now);
      await act(async () => phone.leaveAndComeBack());
      await settle();
      expect(shown.map).toBe(now);
    }
  });

  it('changes at the phone’s own hour while the driver drives: nobody touches the phone or leaves the app', async () => {
    const phone = await openApp('light');
    for (const now of ['dark', 'light'] as const) {
      phone.changePhone(now);
      await settle(6 * 60_000);
      expect(shown.map).toBe(now);
      expect(phone.schemes()).toEqual({ reactNative: 'light', nativewind: 'light' });
    }
    expect(shown.app.filter((scheme) => scheme === 'dark'), 'the rest of the app stays light').toEqual([]);
  });

  it('asks the phone a few times an hour, and not at all behind another app', async () => {
    const phone = await openApp('dark');
    const before = phone.timesAsked();
    await settle(60 * 60_000);
    expect(phone.timesAsked() - before).toBeGreaterThanOrEqual(6);
    expect(phone.timesAsked() - before).toBeLessThanOrEqual(12);
    await act(async () => phone.appGoes('background'));
    const behind = phone.timesAsked();
    await settle(60 * 60_000);
    expect(phone.timesAsked()).toBe(behind);
  });

  it('never draws the rest of the app dark while it asks the phone', async () => {
    const phone = await openApp('dark');
    for (let i = 0; i < 3; i += 1) {
      await act(async () => phone.windowGetsFocus());
      await settle();
    }
    expect(shown.map).toBe('dark');
    expect(shown.app.filter((scheme) => scheme === 'dark')).toEqual([]);
  });

  it('believes a busy phone that answers late', async () => {
    const phone = await openApp('light');
    phone.changePhone('dark');
    phone.phoneAnswersAfter(3_000);

    await act(async () => phone.windowGetsFocus());
    await settle(20_000);

    expect(shown.map).toBe('dark');
    expect(phone.schemes()).toEqual({ reactNative: 'light', nativewind: 'light' });
  });

  it('keeps the theme it had when nothing changed', async () => {
    const phone = await openApp('dark');
    await act(async () => phone.leaveAndComeBack());
    await settle(50);
    expect(shown.map).toBe('dark');
    await settle();
    expect(shown.map).toBe('dark');
  });
});
