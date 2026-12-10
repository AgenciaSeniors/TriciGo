// ============================================================
// Driver settings (app/profile/settings.tsx), TG-93.
//
// Turning "Notificaciones" off deletes this phone's push token: no ride offers
// while the app is not on screen and no keep-alive push. It used to happen on
// one tap with no warning. Now it asks first, and cancelling keeps the token.
// The rows also say what they really do: "Avisos del viaje", the only SMS a
// driver gets, and the 10 km that makes a trip "long".
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderScreen, screenText, flush } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import SettingsScreen from '../../../app/profile/settings';

const TOKEN = 'ExponentPushToken[driver-test]';

const notif = vi.hoisted(() => ({
  resolveExpoPushToken: vi.fn(async () => 'ExponentPushToken[driver-test]'),
  registerPushTokenForUser: vi.fn(async () => 'registered' as const),
}));
vi.mock('@/hooks/useNotifications', () => notif);
vi.mock('../../../modules/driver-overlay', () => ({
  default: { canDrawOverlays: () => true, openOverlaySettings: () => undefined },
  isDriverOverlayAvailable: false,
}));
vi.mock('@/lib/overlayPrompt', () => ({ isXiaomiPhone: () => false, openXiaomiPermissions: async () => undefined }));

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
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
    expect(notif.resolveExpoPushToken).not.toHaveBeenCalled();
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

    expect(notif.resolveExpoPushToken).not.toHaveBeenCalled();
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

    expect(notif.resolveExpoPushToken).toHaveBeenCalled();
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
