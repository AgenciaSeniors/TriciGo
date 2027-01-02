// ============================================================
// TG-93: the theme button on the rider's home keeps the choice.
//
// The button changed the theme only in memory: on the next start the app came
// back with the theme chosen before. It saves the choice the way Settings does
// (setThemeMode), as light or dark, also when the saved mode was "system".
//
// "Opening the app again" is a fresh copy of the theme store (the ?reopen
// import), which loads what is saved, like the store does at startup.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

vi.setConfig({ testTimeout: 30_000 });

const THEME_KEY = '@tricigo/theme_mode';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

let backend: FakeSupabase;
let reopenCount = 0;

/** A new start of the app: a fresh theme store that reads what is saved. */
async function reopenApp() {
  reopenCount += 1;
  const fresh = (await import(/* @vite-ignore */ `../../stores/theme.store.ts?reopen=${reopenCount}`)) as {
    themeStore: typeof themeStore;
  };
  // The saved mode loads asynchronously, as on the phone: let that read finish.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return fresh.themeStore.getState();
}

const themeButton = () => getButton('Cambiar tema');
const buttonIcon = () => themeButton().querySelector('[data-icon]')?.getAttribute('data-icon');

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  themeStore.getState().setMode('light');
});

describe('theme button on the rider home', () => {
  it('saves the choice, and the app opens again with it', async () => {
    await AsyncStorage.setItem(THEME_KEY, 'light');
    const home = await renderScreen(HomeScreen);
    await waitFor(() => themeButton());
    expect(buttonIcon()).toBe('Ionicons:moon-outline');

    await press(themeButton());

    expect(themeStore.getState().resolvedScheme).toBe('dark');
    expect(await AsyncStorage.getItem(THEME_KEY)).toBe('dark');

    // Remount the home: still dark.
    await home.unmount();
    await renderScreen(HomeScreen);
    await waitFor(() => expect(buttonIcon()).toBe('Ionicons:sunny-outline'));

    // Open the app again: the fresh store loads the choice.
    const reopened = await reopenApp();
    expect(reopened.mode).toBe('dark');
    expect(reopened.resolvedScheme).toBe('dark');
  });

  it('from "system", the button saves an explicit light or dark', async () => {
    await AsyncStorage.setItem(THEME_KEY, 'system');
    themeStore.getState().setMode('system');
    const shownBefore = themeStore.getState().resolvedScheme;
    const expected = shownBefore === 'dark' ? 'light' : 'dark';

    await renderScreen(HomeScreen);
    await waitFor(() => themeButton());
    await press(themeButton());

    expect(themeStore.getState().mode).toBe(expected);
    expect(await AsyncStorage.getItem(THEME_KEY)).toBe(expected);
    const reopened = await reopenApp();
    expect(reopened.mode).toBe(expected);
  });
});
