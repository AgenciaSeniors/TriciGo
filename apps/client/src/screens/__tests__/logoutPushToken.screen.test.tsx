// TG-73: exercise the real registration and logout against a controlled transport.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { authService, notificationService } from '@tricigo/api';
import { flush, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { registerForPushNotifications } from '@/services/push.service';
import { useLogout } from '@/hooks/useLogout';
import { SwitchAccountFooter } from '@/components/auth/SwitchAccountFooter';
import { registerPushTokenForUser, unregisterPushTokenForUser, useNotificationSetup } from '@/hooks/useNotifications';
import Profile from '../../../app/(tabs)/profile';
import Devices from '../../../app/profile/devices';

const USER = { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'Test Account', level: 'bronce', is_active: true };
const OTHER = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'ExponentPushToken[screen-test]';
const PREF = '@tricigo/notifications_enabled';
let backend: FakeSupabase;
let logout: () => Promise<boolean>;
let listeners: Set<(state: string) => void>;
let rows: Set<string>;
const key = (user: string, token: string) => `${user}:${token}`;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
async function settle() { for (let i = 0; i < 6; i++) await flush(); }
function writes() { return backend.requests.filter((r) => r.path.startsWith('/rest/v1/user_devices')); }
function apply(req: FakeRequest) {
  if (req.method === 'POST') {
    const row = req.body as { user_id: string; push_token: string };
    rows.add(key(row.user_id, row.push_token));
  }
  if (req.method === 'DELETE') {
    const url = new URL(req.path, 'https://example.invalid');
    rows.delete(key(url.searchParams.get('user_id')!.slice(3), url.searchParams.get('push_token')!.slice(3)));
  }
  return json([]);
}
function App({ screen: Screen }: { screen?: typeof Profile }) {
  const userId = useAuthStore((s) => s.user?.id);
  useNotificationSetup(userId);
  logout = useLogout();
  return Screen ? <Screen /> : null;
}
async function confirmLogout(label: string) {
  await press(getButton(label));
  const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2]!;
  await act(async () => { void buttons.find((b) => b.style === 'destructive')!.onPress!(); });
  await settle();
}
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  rows = new Set([key(USER.id, TOKEN), key(USER.id, 'another-phone'), key(OTHER, TOKEN)]);
  backend.onPath('/rest/v1/user_devices', apply);
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true } as never);
  vi.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValue({ data: TOKEN, type: 'expo' } as never);
  listeners = new Set();
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (s: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('client: logout removes only this phone push token', () => {
  describe.each(['profile', 'web profile', 'devices', 'hook'] as const)('R1 failed logout from %s', (path) => {
    it.each(['true', 'false'])('ends the local session or recovers push with preference %s', async (preference) => {
      const os = Platform.OS;
      if (path === 'web profile') {
        (Platform as { OS: string }).OS = 'web';
        vi.spyOn(window, 'confirm').mockReturnValue(true);
      }
      try {
        await AsyncStorage.setItem(PREF, preference);
        await renderScreen(App, { screen: path === 'devices' ? Devices : path === 'hook' ? undefined : Profile });
        await settle();
        backend.onPath('/rest/v1/user_devices', (req) => {
          const response = apply(req);
          if (req.method === 'DELETE') {
            // The token is deleted, then the network fails during logout and
            // any immediate recovery. A later foreground must retry it.
            vi.mocked(Notifications.getExpoPushTokenAsync).mockRejectedValue(new Error('offline'));
          }
          return response;
        });
        backend.onPath('/auth/v1/logout', () => json({ message: 'Logout unavailable' }, { status: 503 }));
        if (path === 'hook') await act(async () => logout());
        else if (path === 'web profile') {
          await press(getButton(tr('profile.logout')));
          await settle();
        } else await confirmLogout(tr(path === 'devices' ? 'devices.sign_out_all_button' : 'auth.logout'));
        expect(backend.requests.some((r) => r.path.startsWith('/auth/v1/logout'))).toBe(true);
        expect(writes().some((r) => r.method === 'DELETE')).toBe(true);
        const { data: { session } } = await backend.client.auth.getSession();
        if (!session) {
          expect(useAuthStore.getState().user).toBeNull();
        } else {
          expect(useAuthStore.getState().user?.id).toBe(USER.id);
          vi.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValue({ data: TOKEN, type: 'expo' } as never);
          await act(async () => listeners.forEach((listener) => listener('active')));
          await settle();
          expect(rows.has(key(USER.id, TOKEN))).toBe(preference === 'true');
          expect(notificationService.pushRegistrationGeneration(USER.id)).not.toBeNull();
        }
        expect(await AsyncStorage.getItem(PREF)).toBe(preference);
      } finally {
        (Platform as { OS: string }).OS = os;
      }
    });
  });

  it('the shared logout deletes before local signOut and preserves the switch', async () => {
    await AsyncStorage.setItem(PREF, 'true');
    await renderScreen(App);
    await settle();
    const remove = vi.spyOn(notificationService, 'removePushToken');
    const signOut = vi.spyOn(authService, 'signOut');
    await act(async () => logout());
    expect(remove).toHaveBeenCalledWith(USER.id, TOKEN);
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0]!);
    expect(rows).toEqual(new Set([key(USER.id, 'another-phone'), key(OTHER, TOKEN)]));
    expect(useAuthStore.getState().user).toBeNull();
    expect(await AsyncStorage.getItem(PREF)).toBe('true');
  });

  it.each(['offline', 'hung delete', 'hung token'] as const)('%s never prevents signOut', async (failure) => {
    await renderScreen(App);
    await settle();
    // Cold start with no successful registration forces the token resolution path.
    if (failure === 'hung token') {
      await AsyncStorage.setItem(PREF, 'false');
      await act(async () => useAuthStore.getState().setUser({ ...USER, id: '44444444-4444-4444-8444-444444444444' } as never));
    }
    if (failure === 'offline') backend.onPath('/rest/v1/user_devices', () => { throw new TypeError('offline'); });
    const deletion = deferred<Response>();
    if (failure === 'hung delete') backend.onPath('/rest/v1/user_devices', () => deletion.promise);
    if (failure === 'hung token') vi.mocked(Notifications.getExpoPushTokenAsync).mockImplementation(() => new Promise(() => {}));
    const remove = vi.spyOn(notificationService, 'removePushToken');
    const signOut = vi.spyOn(authService, 'signOut');
    vi.useFakeTimers();
    let pending!: Promise<unknown>;
    await act(async () => { pending = logout(); });
    await vi.advanceTimersByTimeAsync(2999);
    if (failure !== 'offline') expect(signOut).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await act(async () => pending);
    expect(signOut).toHaveBeenCalledOnce();
    if (failure !== 'hung token') expect(remove).toHaveBeenCalledWith(USER.id, TOKEN);
    expect(useAuthStore.getState().user).toBeNull();
    // The fake transport ignores AbortSignal; release its response after the
    // deadline so no intentionally hung request leaks into the next test.
    deletion.resolve(json([]));
    await settle();
  });

  it('uses the known token even when Expo stops answering', async () => {
    await renderScreen(App);
    await settle();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockImplementation(() => new Promise(() => {}));
    const remove = vi.spyOn(notificationService, 'removePushToken');
    await act(async () => logout());
    expect(remove).toHaveBeenCalledWith(USER.id, TOKEN);
    expect(rows.has(key(USER.id, TOKEN))).toBe(false);
  });

  it('a failed cold token resolution still leaves registrations paused', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    await renderScreen(App);
    await settle();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockRejectedValue(new Error('offline'));
    await act(async () => logout());
    expect(useAuthStore.getState().user).toBeNull();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValue({ data: TOKEN, type: 'expo' } as never);
    await AsyncStorage.setItem(PREF, 'true');
    await registerPushTokenForUser(USER.id);
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('a previous login resolving after a fresh login cannot register again', async () => {
    const token = deferred<{ data: string; type: 'expo' }>();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => token.promise);
    await renderScreen(App);
    await settle();
    await act(async () => logout());
    await backend.signIn(USER);
    await act(async () => useAuthStore.getState().setUser(USER as never));
    await settle();
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(1);
    await act(async () => token.resolve({ data: TOKEN, type: 'expo' }));
    await settle();
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(rows.has(key(USER.id, TOKEN))).toBe(true);
  });

  it('a token still resolving when logout starts never writes the old account again', async () => {
    const token = deferred<{ data: string; type: 'expo' }>();
    vi.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => token.promise);
    await renderScreen(App);
    await settle();
    await act(async () => logout());
    await act(async () => token.resolve({ data: TOKEN, type: 'expo' }));
    await settle();
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(0);
    expect(rows.has(key(USER.id, TOKEN))).toBe(false);
  });

  it('a write already in flight settles and is deleted before signOut', async () => {
    const write = deferred<void>();
    backend.onPath('/rest/v1/user_devices', async (req) => {
      if (req.method === 'POST') await write.promise;
      return apply(req);
    });
    await renderScreen(App);
    await settle();
    expect(writes().some((r) => r.method === 'POST')).toBe(true);
    const signOut = vi.spyOn(authService, 'signOut');
    let pending!: Promise<unknown>;
    await act(async () => { pending = logout(); });
    await settle();
    expect(signOut).not.toHaveBeenCalled();
    await act(async () => write.resolve());
    await act(async () => pending);
    expect(rows.has(key(USER.id, TOKEN))).toBe(false);
    expect(signOut).toHaveBeenCalledOnce();
  });

  it('a switch delete pending across logout cannot erase the next login token', async () => {
    await renderScreen(App);
    await settle();
    const deletion = deferred<void>();
    let held = false;
    backend.onPath('/rest/v1/user_devices', async (req) => {
      if (req.method === 'DELETE' && !held) {
        held = true;
        await deletion.promise;
      }
      return apply(req);
    });
    await AsyncStorage.setItem(PREF, 'false');
    const switchingOff = unregisterPushTokenForUser(USER.id);
    await settle();
    expect(held).toBe(true);
    await AsyncStorage.setItem(PREF, 'true');
    const signOut = vi.spyOn(authService, 'signOut');
    vi.useFakeTimers();
    let pending!: Promise<unknown>;
    await act(async () => { pending = logout(); });
    await settle();
    expect(signOut).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    await act(async () => pending);
    await backend.signIn(USER);
    await act(async () => useAuthStore.getState().setUser(USER as never));
    await settle();
    // The transport deliberately ignores cancellation: ordering still protects
    // the new login if the old request eventually returns.
    await act(async () => deletion.resolve());
    await switchingOff;
    await settle();
    expect(rows.has(key(USER.id, TOKEN))).toBe(true);
  });

  it.each([USER.id, OTHER])('foreground stays paused until login, then registers %s', async (id) => {
    await renderScreen(App);
    await settle();
    await act(async () => logout());
    const count = writes().filter((r) => r.method === 'POST').length;
    await registerPushTokenForUser(USER.id);
    await act(async () => listeners.forEach((listener) => listener('active')));
    await settle();
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(count);
    await backend.signIn({ id });
    await act(async () => useAuthStore.getState().setUser({ ...USER, id } as never));
    await settle();
    expect(rows.has(key(id, TOKEN))).toBe(true);
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(count + 1);
  });

  it('the switch-account footer uses the logout that deletes the token', async () => {
    await renderScreen(App, { screen: SwitchAccountFooter });
    await settle();
    await confirmLogout(tr('auth.switch_account_prompt'));
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
    expect(rows.has(key(USER.id, TOKEN))).toBe(false);
    expect(rows.has(key(USER.id, 'another-phone'))).toBe(true);
  });

  it('the direct profile logout deletes the token and keeps the switch off', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    await renderScreen(App, { screen: Profile });
    await settle();
    await confirmLogout(tr('auth.logout'));
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
    expect(rows.has(key(USER.id, TOKEN))).toBe(false);
    expect(await AsyncStorage.getItem(PREF)).toBe('false');
    expect(backend.requests.findIndex((r) => r.method === 'DELETE' && r.path.startsWith('/rest/v1/user_devices')))
      .toBeLessThan(backend.requests.findIndex((r) => r.path.startsWith('/auth/v1/logout')));
  });

  it('logout also drains the real startup registration from push.service', async () => {
    await renderScreen(App);
    await settle();
    const write = deferred<void>();
    backend.onPath('/rest/v1/user_devices', async (req) => {
      if (req.method === 'POST') await write.promise;
      return apply(req);
    });
    const startup = registerForPushNotifications();
    await settle();
    expect(writes().filter((r) => r.method === 'POST')).toHaveLength(2);
    const signOut = vi.spyOn(authService, 'signOut');
    let pending!: Promise<unknown>;
    await act(async () => { pending = logout(); });
    await settle();
    expect(signOut).not.toHaveBeenCalled();
    await act(async () => write.resolve());
    await startup;
    await act(async () => pending);
    expect(signOut).toHaveBeenCalledOnce();
    expect(rows.has(key(USER.id, TOKEN))).toBe(false);
  });

  it('the Expo web profile also deletes before signOut and keeps the switch', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      await AsyncStorage.setItem(PREF, 'false');
      await renderScreen(App, { screen: Profile });
      await settle();
      await press(getButton(tr('profile.logout')));
      await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
      expect(rows.has(key(USER.id, TOKEN))).toBe(false);
      expect(await AsyncStorage.getItem(PREF)).toBe('false');
      const deletion = backend.requests.findIndex((r) => r.method === 'DELETE' && r.path.startsWith('/rest/v1/user_devices'));
      expect(deletion).toBeGreaterThanOrEqual(0);
      expect(deletion).toBeLessThan(backend.requests.findIndex((r) => r.path.startsWith('/auth/v1/logout')));
    } finally {
      (Platform as { OS: string }).OS = os;
    }
  });

  it('sign out everywhere deletes only this phone token before global signOut', async () => {
    await renderScreen(App, { screen: Devices });
    await settle();
    await confirmLogout(tr('devices.sign_out_all_button'));
    await waitFor(() => expect(useAuthStore.getState().user).toBeNull());
    expect(rows).toEqual(new Set([key(USER.id, 'another-phone'), key(OTHER, TOKEN)]));
    const request = backend.requests.find((r) => r.path.startsWith('/auth/v1/logout'))!;
    expect(request.path).toContain('scope=global');
    expect(backend.requests.indexOf(writes().filter((r) => r.method === 'DELETE').at(-1)!))
      .toBeLessThan(backend.requests.indexOf(request));
  });
});
