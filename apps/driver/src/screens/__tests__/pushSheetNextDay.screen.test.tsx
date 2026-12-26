// ============================================================
// TG-74 (driver app): after "Ahora no", our notifications sheet comes back the next day
// while the system has never asked, and after 7 days once it did.
//
// On Android 13+ expo-notifications says 'denied' from the install on. Whether
// the system asked is read from Android itself (readPushPermission), so a phone
// that was never asked gets the system's question and not the Settings screen.
// ============================================================

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { Linking } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getButton, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';

// Android's own answer: true only after a refusal it can still ask about.
const android = vi.hoisted(() => ({ refusedBefore: false }));
// react-native-web has no Settings screen and no native modules.
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Linking: { openSettings: vi.fn(async () => undefined) },
  TurboModuleRegistry: {
    get: (name: string) =>
      name === 'PermissionsAndroid'
        ? { shouldShowRequestPermissionRationale: async () => android.refusedBefore }
        : null,
  },
}));

const USER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Persona Prueba',
  role: 'driver',
  is_active: true,
} as const;

const DAY = 24 * 60 * 60 * 1000;
const isUp = () => queryAllButtons('Ahora no').length > 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let backend: FakeSupabase;

beforeEach(async () => {
  // Only the date is fake: the sheet's own 1.5 s wait runs for real.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 10, 9, 5) });
  android.refusedBefore = false;
  // Android 13+ before anyone asked, and the same after one refusal.
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
    { status: 'denied', granted: false, canAskAgain: true } as never,
  );
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER);
});

afterEach(() => {
  vi.useRealTimers();
});

/** Opens the app, says "Ahora no" and closes it. */
async function sayNotNow() {
  const { unmount } = await renderScreen(NotificationPermissionSheet);
  await waitFor(() => expect(isUp()).toBe(true), 5000);
  await press(getButton('Ahora no'));
  await waitFor(() => expect(isUp()).toBe(false));
  await unmount();
}

/** Opens the app `ms` later; true if the sheet comes up by itself. */
async function comesBackAfter(ms: number) {
  vi.setSystemTime(Date.now() + ms);
  const { unmount } = await renderScreen(NotificationPermissionSheet);
  await sleep(2200);
  const up = isUp();
  await unmount();
  return up;
}

describe('our notifications sheet after "Ahora no"', () => {
  it('stays away the rest of the day and comes back the next morning', async () => {
    await sayNotNow();
    expect(await comesBackAfter(DAY / 2)).toBe(false);
    // 9:00 the next day: less than 24 hours after the "Ahora no" of 9:05.
    expect(await comesBackAfter(DAY / 2 - 5 * 60 * 1000)).toBe(true);
  }, 30000);

  it('once the system asked, it is still 7 days', async () => {
    android.refusedBefore = true;
    await sayNotNow();
    expect(await comesBackAfter(2 * DAY)).toBe(false);
    expect(await comesBackAfter(5 * DAY)).toBe(true);
  }, 30000);
});

describe('what the sheet offers on Android', () => {
  it('a phone that was never asked gets the system question, not Settings', async () => {
    await renderScreen(NotificationPermissionSheet);
    await waitFor(() => expect(isUp()).toBe(true), 5000);
    await press(getButton('Activar notificaciones'));
    await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1));
    expect(Linking.openSettings).not.toHaveBeenCalled();
  }, 20000);

  it('after a refusal the button reads "Abrir Configuración" and opens Settings (TG-110)', async () => {
    android.refusedBefore = true;
    await renderScreen(NotificationPermissionSheet);
    await waitFor(() => expect(isUp()).toBe(true), 5000);
    await press(getButton('Abrir Configuración'));
    await waitFor(() => expect(Linking.openSettings).toHaveBeenCalledTimes(1));
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  }, 20000);
});
