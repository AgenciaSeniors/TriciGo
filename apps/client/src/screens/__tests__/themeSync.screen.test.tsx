// ============================================================
// TG-93: "Automático" takes the phone's appearance and keeps following it.
//
// The app forces its scheme through NativeWind, and after that React Native
// reports the forced one as if it were the phone's. So reading it was not
// enough: coming from "Claro" on a phone in dark mode, the app stayed light.
// Runs the installed code of both (realAppearance.ts).
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Scheme = 'light' | 'dark';

// The first test loads the app inside it: 2.8 s in CI, and more than the default 5 s on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

// Every test is a new start of the app. doMock and not mock: a reset of the
// modules keeps what a mock already returned, so from the second test on the
// app would run over the phone of the first one.
beforeEach(() => {
  vi.resetModules();
  vi.doMock('react-native', async (importOriginal) => {
    const real = await import('./realAppearance');
    return {
      ...(await importOriginal<Record<string, unknown>>()),
      Appearance: real.Appearance,
      DeviceEventEmitter: real.DeviceEventEmitter,
      TurboModuleRegistry: { get: (name: string) => (name === 'Appearance' ? real.NativeAppearance : null) },
    };
  });
  vi.doMock('nativewind', async () => {
    const real = await import('./realAppearance');
    return { useColorScheme: () => ({ colorScheme: real.nativewind.get(), setColorScheme: real.nativewind.set }) };
  });
});

/** Opens the app on a phone with this appearance, with what was chosen last time (null: never chose). */
async function openApp(system: Scheme, chosen: 'light' | 'dark' | 'system' | null) {
  const { startOn, phone, nativewind, Appearance, leaveAndComeBack } = await import('./realAppearance');
  startOn(system);
  const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage');
  if (chosen) await AsyncStorage.setItem('@tricigo/theme_mode', chosen);
  const { themeStore, setThemeMode } = await import('@/stores/theme.store');
  const { useThemeSync } = await import('@/stores/themeSync');
  function Root() {
    useThemeSync();
    return null;
  }
  await renderScreen(Root);
  /** One step of the person or the phone, and everything it sets off. */
  const step = async (run: () => void = () => undefined) => {
    await act(async () => run());
    await act(async () => phone.settle());
    await act(async () => phone.settle());
  };
  await step();
  return {
    choose: (mode: 'light' | 'dark' | 'system') => step(() => setThemeMode(mode)),
    changePhone: (scheme: Scheme) => step(() => phone.change(scheme)),
    enterMap: () => step(() => themeStore.getState().setContextMode('map')),
    leaveMap: () => step(() => themeStore.getState().setContextMode('standard')),
    leaveAndComeBack: () => step(leaveAndComeBack),
    /** Our screens, NativeWind's classes, React Native's hook and the phone's own views. */
    mode: () => themeStore.getState().mode,
    everywhere: () => ({
      store: themeStore.getState().resolvedScheme,
      nativewind: nativewind.get(),
      reactNative: Appearance.getColorScheme(),
      phone: phone.inUse,
    }),
  };
}

const all = (scheme: Scheme) => ({ store: scheme, nativewind: scheme, reactNative: scheme, phone: scheme });
const other = (scheme: Scheme): Scheme => (scheme === 'dark' ? 'light' : 'dark');

describe.each<Scheme>(['dark', 'light'])('a phone in %s mode', (system) => {
  it.each<Scheme>(['light', 'dark'])('Automático after %s takes the phone’s', async (before) => {
    const app = await openApp(system, before);
    expect(app.everywhere()).toEqual(all(before));

    await app.choose('system');

    expect(app.everywhere()).toEqual(all(system));
  });

  // Eduardo's decision in TG-93: it used to open light for everyone.
  it('whoever never chose opens in the phone’s and follows it', async () => {
    const app = await openApp(system, null);
    expect(app.mode()).toBe('system');
    expect(app.everywhere()).toEqual(all(system));

    await app.changePhone(other(system));
    expect(app.everywhere()).toEqual(all(other(system)));
  });

  it.each<Scheme>(['light', 'dark'])('whoever chose %s keeps it', async (chosen) => {
    const app = await openApp(system, chosen);
    expect(app.mode()).toBe(chosen);
    expect(app.everywhere()).toEqual(all(chosen));
  });

  it('opens in the phone’s when Automático was chosen before', async () => {
    const app = await openApp(system, 'system');
    expect(app.everywhere()).toEqual(all(system));
  });

  it('Automático keeps following the phone', async () => {
    const app = await openApp(system, other(system));
    await app.choose('system');

    await app.changePhone(other(system));
    expect(app.everywhere()).toEqual(all(other(system)));
    await app.changePhone(system);
    expect(app.everywhere()).toEqual(all(system));
  });

  it('Automático is the same after leaving the app and coming back', async () => {
    const app = await openApp(system, system);
    await app.choose('system');

    await app.leaveAndComeBack();

    expect(app.everywhere()).toEqual(all(system));
  });

  it('takes the phone’s of now, also if it changed while the app forced one', async () => {
    const app = await openApp(other(system), other(system));
    await app.changePhone(system);
    expect(app.everywhere()).toEqual(all(other(system)));

    await app.choose('system');

    expect(app.everywhere()).toEqual(all(system));
  });

  it('a chosen scheme does not follow the phone', async () => {
    const app = await openApp(system, 'system');
    await app.choose(other(system));
    expect(app.everywhere()).toEqual(all(other(system)));

    await app.changePhone(other(system));
    await app.changePhone(system);

    expect(app.everywhere()).toEqual(all(other(system)));
  });

  it('the map is dark in Automático, and leaving it gives back the phone’s', async () => {
    const app = await openApp(system, 'system');

    await app.enterMap();
    expect(app.everywhere()).toEqual(all('dark'));

    await app.leaveMap();
    expect(app.everywhere()).toEqual(all(system));
  });
});
