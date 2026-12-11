// ============================================================
// Driver app: the notifications switch never stays on without a push token,
// and nothing registers a token while it is off (PR #1466, TG-73).
//
// useNotificationSetup kept a ref saying "registered this session" from the
// first registration. The switch's OFF branch deleted the token without
// touching it, so after "off, phone blocks them, on, allowed in system
// Settings" the foreground retry was skipped: the switch said on and the phone
// had no token. These tests run the real useNotificationSetup and the real
// registration against the fake backend, and count the writes to user_devices.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { flush, getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { forgetPushRegistration, useNotificationSetup } from '@/hooks/useNotifications';
import { NotificationPermissionSheet } from '@/components/NotificationPermissionSheet';
import SettingsScreen from '../../../app/profile/settings';

vi.mock('../../../modules/driver-overlay', () => ({
  default: { canDrawOverlays: () => true, openOverlaySettings: () => undefined },
  isDriverOverlayAvailable: false,
}));
vi.mock('@/lib/overlayPrompt', () => ({ isXiaomiPhone: () => false, openXiaomiPermissions: async () => undefined }));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PREF = '@tricigo/notifications_enabled';
/** The token the screen-test stub of expo-notifications mints. */
const TOKEN = 'ExponentPushToken[screen-test]';

/** The app as it runs: the root provider's setup hook and the settings screen. */
function App() {
  useNotificationSetup(USER_ID);
  return <SettingsScreen />;
}

let backend: FakeSupabase;
let appStateListeners: Set<(state: string) => void>;

/** What the phone answers about the notification permission. */
function phoneSays(status: 'granted' | 'denied' | 'undetermined') {
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({
    status,
    granted: status === 'granted',
    canAskAgain: status !== 'denied',
  } as never);
}

/** The app comes back to the front, as after a visit to the phone's settings. */
async function backToFront() {
  await act(async () => appStateListeners.forEach((listener) => listener('active')));
  await settle();
}

/** Lets every request in flight reach the fake backend. */
async function settle() {
  for (let i = 0; i < 6; i++) await flush();
}

function tokenWrites() {
  return backend.requests
    .filter((r) => r.path.startsWith('/rest/v1/user_devices'))
    .map((r) => (r.method === 'POST' ? 'register' : r.method === 'DELETE' ? 'delete' : r.method));
}
const registrations = () => tokenWrites().filter((w) => w === 'register').length;

function getSwitch(): HTMLInputElement {
  const label = tr('profile.notifications_toggle');
  const hits = Array.from(document.body.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`))
    .map((el) => (el instanceof HTMLInputElement ? el : el.querySelector('input')))
    .filter((el): el is HTMLInputElement => !!el && el.type === 'checkbox');
  if (hits.length !== 1) throw new Error(`Expected one notifications switch, found ${hits.length}`);
  return hits[0]!;
}

async function toggle() {
  await act(async () => {
    getSwitch().click();
  });
  await flush();
}

/** Switch off and confirm the warning, as a driver does. */
async function switchOff() {
  await toggle();
  const calls = vi.mocked(Alert.alert).mock.calls;
  const buttons = calls[calls.length - 1]![2] as { style?: string; onPress?: () => void }[];
  await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
  await settle();
}

/** A promise the test resolves when it wants. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  // A new process: nothing is known to be registered yet.
  forgetPushRegistration();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  phoneSays('granted');
  // A blocked phone: the system dialog does not show and the answer stays no.
  vi.mocked(Notifications.requestPermissionsAsync).mockResolvedValue({
    status: 'denied',
    granted: false,
    canAskAgain: false,
  } as never);
  useAuthStore.setState({
    user: { id: USER_ID, role: 'driver' } as never,
    isAuthenticated: true,
    isLoading: false,
  });
  appStateListeners = new Set();
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  }) as never);
  Linking.openSettings = vi.fn(async () => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('driver: the notifications switch and the push token', () => {
  it('off, phone blocks them, on, allowed in system Settings: the token is registered again', async () => {
    await renderScreen(App);
    await settle();
    expect(tokenWrites()).toEqual(['register']);

    await switchOff();
    expect(tokenWrites()).toEqual(['register', 'delete']);

    // The driver blocks them in the phone's settings and comes back.
    phoneSays('denied');
    await backToFront();

    // Tries to switch them on: the phone refuses.
    await toggle();
    await settle();
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(getSwitch().checked).toBe(false);

    // Allows them in system Settings and comes back.
    phoneSays('granted');
    await backToFront();

    expect(getSwitch().checked).toBe(true);
    expect(tokenWrites()).toEqual(['register', 'delete', 'register']);
    const last = backend.requests.filter((r) => r.path.startsWith('/rest/v1/user_devices')).at(-1)!;
    expect(last.body).toMatchObject({ user_id: USER_ID, push_token: TOKEN });

    // Once it is in place, coming back again does not write it again.
    await backToFront();
    expect(registrations()).toBe(2);
  });

  it('with the switch off, allowing them in system Settings registers nothing', async () => {
    await renderScreen(App);
    await settle();
    await switchOff();
    phoneSays('denied');
    await backToFront();
    phoneSays('granted');
    await backToFront();

    expect(tokenWrites()).toEqual(['register', 'delete']);
    expect(getSwitch().checked).toBe(false);
    expect(await AsyncStorage.getItem(PREF)).toBe('false');
  });

  it('a start with the switch off registers nothing, now or on the next foreground', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    await renderScreen(App);
    await settle();
    await backToFront();

    expect(tokenWrites()).toEqual([]);
  });

  it('switched back on and the registration failed: the next foreground retries it', async () => {
    await renderScreen(App);
    await settle();
    await switchOff();

    vi.mocked(Notifications.getExpoPushTokenAsync).mockRejectedValueOnce(
      Object.assign(new Error('no application id'), { code: 'ERR_NOTIFICATIONS_NO_APPLICATION_ID' }),
    );
    await toggle();
    await settle();
    expect(getSwitch().checked).toBe(true);
    expect(tokenWrites()).toEqual(['register', 'delete']);

    await backToFront();
    expect(tokenWrites()).toEqual(['register', 'delete', 'register']);
  });

  it('the phone blocked them while registered (send-push drops the token): allowed again, it is registered again', async () => {
    await renderScreen(App);
    await settle();
    expect(registrations()).toBe(1);

    phoneSays('denied');
    await backToFront();
    phoneSays('granted');
    await backToFront();

    expect(registrations()).toBe(2);
  });

  it('a new device token registers again; the same one does not', async () => {
    await renderScreen(App);
    await settle();
    const onToken = vi.mocked(Notifications.addPushTokenListener).mock.calls.at(-1)![0] as (t: {
      data: string;
    }) => void;

    // Every read of the token fires the listener with the same token.
    await act(async () => onToken({ data: 'fcm-a' }));
    await act(async () => onToken({ data: 'fcm-a' }));
    await settle();
    expect(registrations()).toBe(1);

    await act(async () => onToken({ data: 'fcm-b' }));
    await settle();
    expect(registrations()).toBe(2);
  });

  it('switched off while switching on was still registering: the token ends up deleted', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    await renderScreen(App);
    await settle();

    const slowToken = deferred<{ data: string; type: 'expo' }>();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => slowToken.promise as never);
    await toggle(); // on: waits for the token
    await switchOff(); // off before the token arrives
    expect(tokenWrites()).toEqual(['delete']);

    await act(async () => slowToken.resolve({ data: TOKEN, type: 'expo' }));
    await settle();

    expect(tokenWrites()).toEqual(['delete', 'register', 'delete']);
    expect(await AsyncStorage.getItem(PREF)).toBe('false');
  });

  it('switched back on while switching off was still deleting: the token ends up registered', async () => {
    await renderScreen(App);
    await settle();

    const slowToken = deferred<{ data: string; type: 'expo' }>();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => slowToken.promise as never);
    await switchOff(); // waits for the token before deleting
    await toggle(); // on: registers right away
    await settle();
    expect(tokenWrites()).toEqual(['register', 'register']);

    await act(async () => slowToken.resolve({ data: TOKEN, type: 'expo' }));
    await settle();

    expect(tokenWrites()).toEqual(['register', 'register', 'delete', 'register']);
    expect(getSwitch().checked).toBe(true);
  });
});

describe('driver: "Activar notificaciones" with the switch off', () => {
  function SignedInApp() {
    useNotificationSetup(USER_ID);
    return <NotificationPermissionSheet />;
  }

  it('turns the switch on, so the token it registers is kept', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    phoneSays('undetermined');
    vi.mocked(Notifications.requestPermissionsAsync).mockImplementationOnce(async () => {
      phoneSays('granted');
      return { status: 'granted', granted: true, canAskAgain: true } as never;
    });
    await renderScreen(SignedInApp);
    await waitFor(() => getByText('Activa las notificaciones'), 15000);

    await press(getButton('Activar notificaciones'));
    await settle();

    expect(await AsyncStorage.getItem(PREF)).toBe('true');
    expect(tokenWrites()).toEqual(['register']);
  }, 20000);
});
