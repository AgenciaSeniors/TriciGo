// ============================================================
// Driver settings (app/profile/settings.tsx), TG-93.
//
// Turning "Notificaciones" off deletes this phone's push token: no ride offers
// while the app is not on screen and no keep-alive push. It used to happen on
// one tap with no warning. Now it asks first, and cancelling keeps the token.
// The rows also say what they really do: "Avisos del viaje", the only SMS a
// driver gets, and the 10 km that makes a trip "long".
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICON_TILE_TINT } from '@tricigo/ui/IconTile';
import { act } from 'react';
import { logger } from '@tricigo/utils';
import { Alert, AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { getButton, press, queryAllButtons, renderScreen, screenText, flush } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import SettingsScreen from '../../../app/profile/settings';

// The token the screen-test stub of expo-notifications mints.
const TOKEN = 'ExponentPushToken[screen-test]';

const notif = vi.hoisted(() => ({
  registerPushTokenForUser: vi.fn(async (): Promise<'registered' | 'denied'> => 'registered'),
}));
vi.mock('@/hooks/useNotifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useNotifications')>()),
  ...notif,
}));
vi.mock('../../../modules/driver-overlay', () => ({
  default: { canDrawOverlays: () => true, openOverlaySettings: () => undefined },
  isDriverOverlayAvailable: false,
}));
vi.mock('@/lib/overlayPrompt', () => ({ isXiaomiPhone: () => false, openXiaomiPermissions: async () => undefined }));

let backend: FakeSupabase;

/** What the phone answers about the notification permission. */
function phoneSays(status: 'granted' | 'denied' | 'undetermined') {
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({
    status,
    granted: status === 'granted',
    canAskAgain: status !== 'denied',
  } as never);
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  phoneSays('granted');
  useAuthStore.setState({
    user: { id: '11111111-1111-4111-8111-111111111111', role: 'driver' } as never,
    isAuthenticated: true,
    isLoading: false,
  });
});

/** The checkbox react-native-web renders for a Switch with this accessible name. */
function getSwitch(label: string): HTMLInputElement {
  const hits = Array.from(document.body.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`))
    .map((el) => (el instanceof HTMLInputElement ? el : el.querySelector('input')))
    .filter((el): el is HTMLInputElement => !!el && el.type === 'checkbox');
  if (hits.length !== 1) throw new Error(`Expected one switch named ${label}, found ${hits.length}`);
  return hits[0]!;
}

async function toggle(sw: HTMLInputElement) {
  await act(async () => {
    sw.click();
  });
  await flush();
}

function deleteRequests() {
  return backend.requests.filter((r) => r.method === 'DELETE' && r.path.startsWith('/rest/v1/user_devices'));
}

/** The buttons of the last Alert.alert call. */
function lastAlertButtons() {
  const calls = vi.mocked(Alert.alert).mock.calls;
  const last = calls[calls.length - 1]!;
  return last[2] as { text: string; style?: string; onPress?: () => void }[];
}

describe('driver settings: switching notifications off', () => {
  it('uses the same shared switch for notifications and their categories', async () => {
    await renderScreen(SettingsScreen);
    await flush();
    for (const key of ['profile.notifications_toggle', 'profile.notif_trip_requests', 'profile.notif_chat']) {
      const box = getSwitch(tr(key)).parentElement!;
      expect(box.style.width).toBe('40px');
      expect(box.style.transform).toBe('');
      expect((box.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(255, 77, 0)');
    }
    const sms = getSwitch(tr('profile.notif_sms'));
    expect(sms.checked).toBe(false);
    expect((sms.previousElementSibling as HTMLElement).style.backgroundColor).toBe('rgb(82, 82, 82)');
  });

  it('asks first and does not touch the token yet', async () => {
    await renderScreen(SettingsScreen);
    const sw = getSwitch(tr('profile.notifications_toggle'));
    expect(sw.checked).toBe(true);

    await toggle(sw);

    expect(Alert.alert).toHaveBeenCalledWith(
      tr('profile.notif_off_confirm_title'),
      tr('profile.notif_off_confirm_msg'),
      expect.any(Array),
      expect.anything(),
    );
    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(deleteRequests()).toHaveLength(0);
    expect(getSwitch(tr('profile.notifications_toggle')).checked).toBe(true);
  });

  it('cancelling keeps the token and the switch on', async () => {
    await renderScreen(SettingsScreen);
    await toggle(getSwitch(tr('profile.notifications_toggle')));

    const cancel = lastAlertButtons().find((b) => b.style === 'cancel')!;
    await act(async () => {
      cancel.onPress?.();
    });
    await flush();

    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(deleteRequests()).toHaveLength(0);
    expect(getSwitch(tr('profile.notifications_toggle')).checked).toBe(true);
    expect(await AsyncStorage.getItem('@tricigo/notifications_enabled')).not.toBe('false');
  });

  it('confirming deletes the token, as before', async () => {
    await renderScreen(SettingsScreen);
    await toggle(getSwitch(tr('profile.notifications_toggle')));

    const confirm = lastAlertButtons().find((b) => b.style === 'destructive')!;
    expect(confirm.text).toBe(tr('profile.notif_off_confirm_action'));
    await act(async () => {
      confirm.onPress?.();
    });
    await flush();

    const deletes = deleteRequests();
    expect(deletes).toHaveLength(1);
    expect(decodeURIComponent(deletes[0]!.path)).toContain(`push_token=eq.${TOKEN}`);
    expect(getSwitch(tr('profile.notifications_toggle')).checked).toBe(false);
    expect(await AsyncStorage.getItem('@tricigo/notifications_enabled')).toBe('false');
  });

  it('switching back on needs no confirmation', async () => {
    await AsyncStorage.setItem('@tricigo/notifications_enabled', 'false');
    await renderScreen(SettingsScreen);
    const sw = getSwitch(tr('profile.notifications_toggle'));
    expect(sw.checked).toBe(false);

    await toggle(sw);

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(notif.registerPushTokenForUser).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      { promptIfNeeded: true },
    );
  });
});

describe('driver settings: what each row says', () => {
  it('names the ride category "Avisos del viaje"', async () => {
    await renderScreen(SettingsScreen);
    expect(tr('profile.notif_trip_requests')).toBe('Avisos del viaje');
    expect(screenText()).toContain('Avisos del viaje');
    expect(screenText()).not.toContain('Solicitudes de viaje');
  });

  it('says the only SMS a driver gets is a cancelation', async () => {
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain(tr('profile.notif_sms_desc_driver'));
    expect(screenText()).not.toContain(tr('profile.notif_sms_desc'));
    expect(tr('profile.notif_sms_desc_driver')).toMatch(/cancele/);
  });

  // TG-93: nothing on the server reads the language; the categories are one row per account.
  it('says what the language and the categories are', async () => {
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain('Idioma de la app');
    expect(screenText()).toContain('Las notificaciones, los SMS y los correos que te enviamos llegan en español.');
    expect(screenText()).toContain('valen igual en la app de pasajero y en la de conductor');
    expect(screenText()).not.toContain('Idioma preferido');
  });

  it('the marketing consent is only for email', async () => {
    useAuthStore.setState({ user: { id: '11111111-1111-4111-8111-111111111111', role: 'driver', marketing_opt_in: true } as never });
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain('Novedades por correo');
    expect(screenText()).not.toMatch(/WhatsApp/);
  });

  it('says from how many km a trip is long', async () => {
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain('Si lo apagas, no vas a recibir viajes de más de 10 km');
  });
});

// TG-73: the switch said "on" while the phone blocked every notification.
describe('driver settings: notifications blocked by the phone', () => {
  const PREF = '@tricigo/notifications_enabled';
  const OPEN_SETTINGS = tr('notifications.open_settings_button');
  const isOn = () => getSwitch(tr('profile.notifications_toggle')).checked;

  /** The app comes back to the front, as after a visit to the phone's settings. */
  let backToFront: () => Promise<void>;
  beforeEach(() => {
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }) as never);
    backToFront = async () => {
      await act(async () => listeners.forEach((listener) => listener('active')));
      await flush();
    };
    Linking.openSettings = vi.fn(async () => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('is off, says why and opens the phone settings', async () => {
    phoneSays('denied');
    await renderScreen(SettingsScreen);

    expect(isOn()).toBe(false);
    expect(screenText()).toContain(tr('profile.notif_phone_off'));
    expect(screenText()).not.toContain(tr('profile.notif_trip_requests'));
    await press(getButton(OPEN_SETTINGS));
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });

  it('comes back on when the driver returns with the permission', async () => {
    phoneSays('denied');
    await renderScreen(SettingsScreen);
    expect(isOn()).toBe(false);
    phoneSays('granted');
    await backToFront();

    expect(isOn()).toBe(true);
    expect(screenText()).not.toContain(tr('profile.notif_phone_off'));
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(0);
  });

  it('stays off when the driver had turned it off', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    phoneSays('denied');
    await renderScreen(SettingsScreen);
    phoneSays('granted');
    await backToFront();

    expect(isOn()).toBe(false);
    expect(screenText()).not.toContain(tr('profile.notif_phone_off'));
    expect(await AsyncStorage.getItem(PREF)).toBe('false');
  });

  it('turning it on while blocked offers the phone settings and remembers the choice', async () => {
    await AsyncStorage.setItem(PREF, 'false');
    phoneSays('denied');
    notif.registerPushTokenForUser.mockResolvedValueOnce('denied');
    await renderScreen(SettingsScreen);
    await toggle(getSwitch(tr('profile.notifications_toggle')));

    expect(isOn()).toBe(false);
    const open = lastAlertButtons().find((b) => b.text === OPEN_SETTINGS)!;
    await act(async () => open.onPress!());
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);

    phoneSays('granted');
    await backToFront();
    expect(isOn()).toBe(true);
  });

  it('when the phone never asked, the button asks', async () => {
    phoneSays('undetermined');
    notif.registerPushTokenForUser.mockImplementationOnce(async () => {
      phoneSays('granted');
      return 'registered';
    });
    await renderScreen(SettingsScreen);
    expect(isOn()).toBe(false);

    await press(getButton(tr('notifications.enable_button')));

    expect(Linking.openSettings).not.toHaveBeenCalled();
    expect(isOn()).toBe(true);
  });

  it('says nothing when the permission cannot be read', async () => {
    vi.mocked(Notifications.getPermissionsAsync).mockRejectedValue(new Error('no module'));
    await renderScreen(SettingsScreen);

    expect(isOn()).toBe(true);
    expect(screenText()).not.toContain(tr('profile.notif_phone_off'));
  });
});

const promoKey = '@tricigo/notif_promos';
const prefRead = '/rest/v1/rpc/ensure_notification_preferences';
const prefWrite = '/rest/v1/notification_preferences';
const promos = () => getSwitch(tr('profile.notif_promos'));
const unavailable = () => json({ message: 'unavailable' }, { status: 503 });

async function expectPromos(enabled: boolean) {
  await flush();
  const stored = await AsyncStorage.getItem(promoKey);
  expect({ checked: promos().checked, stored }).toEqual({ checked: enabled, stored: String(enabled) });
}

describe('driver settings: promotion notifications (TG-12)', () => {

  // TG-188: release each PATCH independently of the order of the taps.
  async function startPromoChanges(initial: boolean, count: number) {
    const replies: ((response: Response) => void)[] = [];
    backend.onPath(prefRead, () => json({ chat_messages: true, promotions: initial }));
    backend.onPath(prefWrite, ({ body }) => {
      if (body && typeof body === 'object' && 'promotions' in body) {
        return new Promise<Response>(resolve => { replies.push(resolve); });
      }
      return json(body);
    });
    await renderScreen(SettingsScreen);
    await expectPromos(initial);
    for (let i = 0; i < count; i++) await toggle(promos());
    expect(replies).toHaveLength(count);
    return async (index: number, response: Response) => {
      await act(async () => replies[index]!(response));
      await flush();
    };
  }

  it.each([true, false])('ignores a late failure after two successful saves starting at %s', async (initial) => {
    const reply = await startPromoChanges(initial, 3);
    await toggle(getSwitch(tr('profile.notif_chat')));
    await reply(1, json({ promotions: initial }));
    await reply(2, json({ promotions: !initial }));
    await reply(0, unavailable());
    await expectPromos(!initial);
    expect(getSwitch(tr('profile.notif_chat')).checked).toBe(false);
    expect(await AsyncStorage.getItem('@tricigo/notif_chat')).toBe('false');
  });

  it('keeps the first save when it succeeds after the second fails', async () => {
    const reply = await startPromoChanges(true, 2);
    await reply(1, unavailable());
    await expectPromos(false);
    await reply(0, json({ promotions: false }));
    await expectPromos(false);
  });

  it('keeps the second save when the third fails and the first succeeds last', async () => {
    const reply = await startPromoChanges(true, 3);
    await reply(2, unavailable());
    await expectPromos(true);
    await reply(1, json({ promotions: true }));
    await reply(0, json({ promotions: false }));
    await expectPromos(true);
  });

  it('restores the opening value when both saves fail in reverse order', async () => {
    const reply = await startPromoChanges(true, 2);
    await reply(1, unavailable());
    await expectPromos(false);
    await reply(0, unavailable());
    await expectPromos(true);
  });

  it('restores the last confirmed choice when the next two saves fail', async () => {
    const reply = await startPromoChanges(true, 3);
    await reply(0, json({ promotions: false }));
    await reply(1, unavailable());
    const warn = vi.spyOn(logger, 'warn');
    try {
      await reply(2, unavailable());
      await expectPromos(false);
      expect(warn).toHaveBeenCalledWith(
        '[DriverSettings] Failed to save notification preference',
        { error: expect.any(String) },
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('rolls back to the newer success even if an older success arrives later', async () => {
    const reply = await startPromoChanges(true, 3);
    await reply(1, json({ promotions: true }));
    await reply(0, json({ promotions: false }));
    await expectPromos(false);
    await reply(2, unavailable());
    await expectPromos(true);
  });

  it('restores the opening value when neither save succeeds', async () => {
    const reply = await startPromoChanges(false, 2);
    await reply(0, unavailable());
    await reply(1, unavailable());
    await expectPromos(false);
  });
  it.each([true, false])('changes just promotions from %s and keeps the local copy', async (initial) => {
    backend.onPath(prefRead, () => json({ promotions: initial, chat_messages: true }));
    backend.onPath(prefWrite, req => json(req.body));
    await renderScreen(SettingsScreen);
    await expectPromos(initial);

    await toggle(promos());
    await expectPromos(!initial);
    const writes = backend.requests.filter(r => r.method === 'PATCH' && r.path.startsWith(prefWrite));
    expect(writes.map(r => r.body)).toEqual([{ promotions: !initial, updated_at: expect.any(String) }]);
    expect(getSwitch(tr('profile.notif_chat')).checked).toBe(true);
    expect(await AsyncStorage.getItem('@tricigo/notif_chat')).toBe('true');
  });

  it.each([true, false])('restores %s when the only save fails', async (initial) => {
    backend.onPath(prefRead, () => json({ promotions: initial }));
    backend.onPath(prefWrite, unavailable);
    await renderScreen(SettingsScreen);
    await expectPromos(initial);

    await toggle(promos());
    expect(backend.requests.some(r => r.method === 'PATCH' && r.path.startsWith(prefWrite))).toBe(true);
    await expectPromos(initial);
  });

  it('still rolls back a failed promotion save after an unrelated chat change', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const chat = () => getSwitch(tr('profile.notif_chat'));
    backend.onPath(prefRead, () => json({ promotions: true, chat_messages: true }));
    backend.onPath(prefWrite, ({ body }) => {
      if (body && typeof body === 'object' && 'promotions' in body) return pending;
      return json(body);
    });
    await renderScreen(SettingsScreen);
    await expectPromos(true);
    await toggle(promos());
    await expectPromos(false);
    await toggle(chat());
    expect(chat().checked).toBe(false);

    await act(async () => { finish(unavailable()); });
    await expectPromos(true);
    expect(chat().checked).toBe(false);
    expect(await AsyncStorage.getItem('@tricigo/notif_chat')).toBe('false');
  });

  it('keeps a newer choice when the opening read completes late', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    await AsyncStorage.setItem(promoKey, 'true');
    backend.onPath(prefRead, () => pending);
    backend.onPath(prefWrite, req => json(req.body));
    await renderScreen(SettingsScreen);
    await expectPromos(true);
    expect(backend.requests.some(r => r.path.startsWith(prefRead))).toBe(true);
    await toggle(promos());
    await expectPromos(false);

    await act(async () => { finish(json({ promotions: true })); });
    await expectPromos(false);
  });
});

// Eduardo, 23/12: every icon box of Configuración is the common orange one.
// None of its rows deletes anything, so no box keeps the red, amber or blue.
describe('driver settings: one icon box colour (TG-104)', () => {
  /** The backgrounds of the icon boxes: an orange, amber, red or green tint. */
  function iconBoxTints(): string[] {
    return Array.from(document.body.querySelectorAll<HTMLElement>('div'))
      .map((el) => el.style.backgroundColor)
      .filter((bg) => /^rgba\((255, 77, 0|245, 158, 11|239, 68, 68|16, 185, 129), 0\.1\)$/.test(bg));
  }

  it('draws every icon box in the orange tint', async () => {
    await renderScreen(SettingsScreen);
    const tints = iconBoxTints();
    expect(tints.length).toBeGreaterThanOrEqual(3);
    expect(new Set(tints)).toEqual(new Set([ICON_TILE_TINT.light.replace(/0\.10\)$/, '0.1)')]));
  });

  it('asks for no other tone, also on the rows a test phone does not show', () => {
    const src = readFileSync(join(__dirname, '../../../app/profile/settings.tsx'), 'utf8');
    const tones = Array.from(src.matchAll(/iconBg="([a-z]+)"/g), (m) => m[1]);
    expect(tones.length).toBe(5);
    expect(new Set(tones)).toEqual(new Set(['primary']));
  });
});
