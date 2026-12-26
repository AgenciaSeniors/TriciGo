// ============================================================
// Rider profile and settings, TG-93.
//
// "Viajes recurrentes" was in the menu even with recurring_rides_enabled off,
// and its screen then said the feature is not available. The appearance card
// only offered light or dark, so whoever touched it lost "follow the phone".
// The SMS row said it only arrives "cuando no tengas conexión", but the SMS is
// sent whether or not the phone is online.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, AppState, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Notifications from 'expo-notifications';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import { getSupabaseClient } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';
import ProfileScreen from '../../../app/(tabs)/profile';
import SettingsScreen from '../../../app/profile/settings';
import '@/lib/chatOutbox';
import RidePreferencesScreen from '../../../app/profile/ride-preferences';

const flags = vi.hoisted(() => ({ recurring: false, preferences: false }));
vi.mock('@tricigo/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/api')>();
  return {
    ...actual,
    // The real hook caches a flag for 5 minutes across renders, so two tests
    // with the flag in different states would read the first one's value.
    useFeatureFlag: (key: string, defaultValue = false) =>
      key === 'recurring_rides_enabled' ? flags.recurring : key === 'ride_preferences_enabled' ? flags.preferences : defaultValue,
  };
});

const register = vi.hoisted(() => vi.fn(async (): Promise<'registered' | 'denied'> => 'registered'));
vi.mock('@/hooks/useNotifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useNotifications')>()),
  registerPushTokenForUser: register,
}));

// What reaches the native Switch: react-native-web drops the hint (TG-335).
const nativeSwitch = vi.hoisted(() => new Map<string, { hint?: string; value?: boolean; disabled?: boolean }>());
vi.mock('react-native', async (original) => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Switch: (props: import('react-native').SwitchProps) => {
      if (props.accessibilityLabel) {
        nativeSwitch.set(props.accessibilityLabel, {
          hint: props.accessibilityHint,
          value: props.value,
          disabled: props.disabled ?? undefined,
        });
      }
      return <rn.Switch {...props} />;
    },
  };
});

let backend: FakeSupabase;

/** What the phone answers about the notification permission. */
function phoneSays(status: 'granted' | 'denied' | 'undetermined') {
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({
    status,
    granted: status === 'granted',
    canAskAgain: status !== 'denied',
  } as never);
}

/** The checkbox react-native-web renders for a Switch with this accessible name. */
function getSwitch(label: string): HTMLInputElement {
  const hits = Array.from(document.body.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`))
    .map((el) => (el instanceof HTMLInputElement ? el : el.querySelector('input')))
    .filter((el): el is HTMLInputElement => !!el && el.type === 'checkbox');
  if (hits.length !== 1) throw new Error(`Expected one switch named ${label}, found ${hits.length}`);
  return hits[0]!;
}

async function toggle(sw: HTMLInputElement) {
  await act(async () => sw.click());
  await flush();
}

/** The buttons of the last Alert.alert call. */
function lastAlertButtons() {
  return vi.mocked(Alert.alert).mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  flags.recurring = false;
  flags.preferences = false;
  phoneSays('granted');
  themeStore.setState({ mode: 'light', resolvedScheme: 'light', contextMode: 'standard' });
  useAuthStore.setState({
    user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'Ana Pérez' } as never,
    isAuthenticated: true,
    isLoading: false,
  });
});

const RECURRING = 'Viajes recurrentes';

it('uses a full-size orange switch for push notifications and their categories', async () => {
  await renderScreen(SettingsScreen);
  await flush();
  const boxes = ['profile.notifications_toggle', 'profile.notif_rides', 'profile.notif_chat']
    .map((key) => getSwitch(tr(key)).parentElement!);
  for (const box of boxes) {
    expect(box.style.width).toBe('40px');
    expect(box.style.transform).toBe('');
    expect((box.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(255, 77, 0)');
  }
});

describe('rider profile: Viajes recurrentes', () => {
  it('is hidden while recurring_rides_enabled is off', async () => {
    await renderScreen(ProfileScreen);
    expect(screenText()).toContain(tr('profile.corporate'));
    expect(queryAllButtons(RECURRING)).toHaveLength(0);
    expect(screenText()).not.toContain(RECURRING);
  });

  it('shows while the flag is on', async () => {
    flags.recurring = true;
    await renderScreen(ProfileScreen);
    expect(queryAllButtons(RECURRING).length).toBeGreaterThan(0);
  });
});

/** The appearance option with this name (react-native-web: role="radio"). */
function getRadio(label: string): HTMLElement {
  const hits = Array.from(document.body.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
    (el) => el.getAttribute('aria-label') === label,
  );
  if (hits.length !== 1) throw new Error(`Expected one option named ${label}, found ${hits.length}`);
  return hits[0]!;
}

describe('rider settings: default payment (TG-43, R8-06)', () => {
  const profile = { id: '33333333-3333-4333-8333-333333333333', default_payment_method: 'mixed' };
  const path = '/rest/v1/customer_profiles';
  const row = () => getButton(tr('profile.payment_method'));
  const saves = () => backend.requests.filter(r => r.path.startsWith(path) && r.method === 'PATCH');

  async function openPicker(fail = false) {
    backend.onPath(path, req => {
      if (req.method === 'GET') return restRowsResponse(req, [profile]);
      if (fail) return json({ message: 'save failed' }, { status: 400 });
      return restRowsResponse(req, [{ ...profile, default_payment_method: 'tricicoin' }]);
    });
    await renderScreen(SettingsScreen);
    await waitFor(() => expect(row().textContent).toContain(tr('profile.payment_mixed')));
    await press(row());
  }

  it('opens all three options without saving and ignores the current choice', async () => {
    await openPicker();
    expect(saves()).toHaveLength(0);
    const methods = document.querySelectorAll('[role="radiogroup"] [role="radio"]');
    expect(Array.from(methods, method => method.getAttribute('aria-label'))).toEqual([
      tr('profile.payment_cash'), tr('profile.payment_tricicoin'), tr('profile.payment_mixed'),
    ]);
    const current = getRadio(tr('profile.payment_mixed'));
    await press(current);
    expect(saves()).toHaveLength(0);
    expect(row().textContent).toContain(tr('profile.payment_mixed'));
  });

  it('saves the chosen method once on the loaded customer profile', async () => {
    await openPicker();
    await press(getRadio(tr('profile.payment_tricicoin')));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]!.path).toContain('id=eq.' + profile.id);
    expect(saves()[0]!.body).toEqual({ default_payment_method: 'tricicoin' });
    expect(row().textContent).toContain(tr('profile.payment_tricicoin'));
  });

  it('shows the previous method and a warning when the write fails', async () => {
    await openPicker(true);
    await press(getRadio(tr('profile.payment_cash')));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text1: tr('errors.preferences_save_failed') }),
    ));
    expect(saves()).toHaveLength(1);
    expect(row().textContent).toContain(tr('profile.payment_mixed'));
  });
});

describe('rider profile: appearance', () => {
  it('offers Automático, Claro and Oscuro', async () => {
    await renderScreen(ProfileScreen);
    expect(getRadio(tr('profile.theme_auto')).getAttribute('aria-checked')).toBe('false');
    expect(getRadio(tr('profile.theme_light')).getAttribute('aria-checked')).toBe('true');
    expect(getRadio(tr('profile.theme_dark')).getAttribute('aria-checked')).toBe('false');
  });

  // That the app then takes the phone's scheme is in themeSync.screen.test.tsx.
  it('Automático is chosen and remembered', async () => {
    await renderScreen(ProfileScreen);

    await press(getRadio(tr('profile.theme_auto')));

    expect(themeStore.getState().mode).toBe('system');
    expect(await AsyncStorage.getItem('@tricigo/theme_mode')).toBe('system');
    expect(getRadio(tr('profile.theme_auto')).getAttribute('aria-checked')).toBe('true');
  });

  it('Oscuro stays dark whatever the phone says', async () => {
    await renderScreen(ProfileScreen);

    await press(getRadio(tr('profile.theme_dark')));

    expect(themeStore.getState().mode).toBe('dark');
    expect(themeStore.getState().resolvedScheme).toBe('dark');
    themeStore.getState().setSystemScheme('light');
    expect(themeStore.getState().resolvedScheme).toBe('dark');
  });
});

describe('rider settings: SMS alerts', () => {
  it('says the SMS comes with the notification, not only without connection', async () => {
    await renderScreen(SettingsScreen);
    const text = tr('profile.notif_sms_desc');
    expect(screenText()).toContain(text);
    expect(text).not.toMatch(/conexi[oó]n/);
    expect(text).toMatch(/Además de la notificación/);
  });

});

// TG-93: each text says what the setting does today. No function of the server reads the language,
// the categories are one row per account that both apps share, and only the campaign emails look at
// the marketing consent.
describe('rider settings: what the rows say', () => {
  it('the language is the one of the app, and what we send comes in Spanish', async () => {
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain('Idioma de la app');
    expect(screenText()).toContain('Las notificaciones, los SMS y los correos que te enviamos llegan en español.');
    expect(screenText()).not.toContain('Idioma preferido');
  });

  it('the categories are of the account, in both apps', async () => {
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain('valen igual en la app de pasajero y en la de conductor');
  });

  it('the marketing consent is only for email', async () => {
    useAuthStore.setState({
      user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'Ana Pérez', marketing_opt_in: true } as never,
    });
    await renderScreen(SettingsScreen);
    expect(screenText()).toContain('Novedades por correo');
    expect(screenText()).not.toMatch(/WhatsApp/);
  });
});

describe('rider preferences', () => {
  it('says the driver sees them after accepting, and what to do for special help', async () => {
    flags.preferences = true;
    await renderScreen(RidePreferencesScreen);
    expect(screenText()).toContain('El conductor las ve después de aceptar tu viaje, y no se usan para elegirlo.');
  });
});

// TG-150: the driver's button did nothing on Android (it relied on the iOS-only Alert.prompt). The
// rider's asks with Alert.alert, which works on both. These tests run as Android.
describe('rider settings: Eliminar cuenta', () => {
  const ME = '11111111-1111-4111-8111-111111111471';
  const OTHER = '22222222-2222-4222-8222-222222222471';
  const deletions = () => backend.requests.filter((r) => r.path.startsWith('/functions/v1/delete-account'));

  // Codex, chat-queue-everywhere-v4 (B1): the account was deleted and its messages stayed on the phone.
  it.each([
    { reads: 'fail for a moment', ms: 100, deleted: true },
    { reads: 'keep failing', ms: 60_000, deleted: false },
  ])('the reads of the session $reads: the messages go away only with the account', async ({ ms, deleted }) => {
    const waiting = (senderId: string) => ['@tricigo/chat_outgoing_queue', senderId, 'ride-1', 'local-1'].join(':');
    await AsyncStorage.multiSet([ME, OTHER].map((senderId) => [
      waiting(senderId),
      JSON.stringify({ localId: 'local-1', rideId: 'ride-1', senderId, body: 'Ya llego', queuedAt: 1 }),
    ] as [string, string]));
    backend.onPath('/auth/v1/', () => json({}));
    backend.onFunction('delete-account', () => json({ success: true }));
    await backend.signIn({ id: ME });
    await renderScreen(SettingsScreen);
    await press(queryAllButtons(new RegExp(tr('profile.delete_account')))[0]!);
    const buttons = vi.mocked(Alert.alert).mock.calls[0]![2] as { style?: string; onPress?: () => Promise<void> }[];
    backend.failSessionReads(ms);
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());

    expect(deletions()).toHaveLength(deleted ? 1 : 0);
    const kept = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith('@tricigo/chat_outgoing_queue:'));
    expect(kept.sort()).toEqual((deleted ? [OTHER] : [ME, OTHER]).map(waiting));
    if (!deleted) expect(Alert.alert).toHaveBeenLastCalledWith(tr('errors.generic_title'), tr('profile.delete_account_error'));
  });

  it('asks first, and confirming deletes the account once', async () => {
    backend.onPath('/auth/v1/', () => json({}));
    backend.onFunction('delete-account', () => json({ success: true }));
    await backend.signIn({ id: ME });
    await renderScreen(SettingsScreen);

    await press(queryAllButtons(new RegExp(tr('profile.delete_account')))[0]!);
    expect(Alert.alert).toHaveBeenCalledWith(
      tr('profile.delete_account_confirm_title'),
      tr('profile.delete_account_confirm_msg'),
      expect.any(Array),
    );
    expect(deletions()).toHaveLength(0);

    const buttons = vi.mocked(Alert.alert).mock.calls[0]![2] as { style?: string; onPress?: () => Promise<void> }[];
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(deletions()).toHaveLength(1);
    expect(deletions()[0]!.body).toEqual({});
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  // Codex, chat-queue-everywhere-v5 (B1).
  it.each([
    { meanwhile: 'nobody else signs in', next: ME, stays: false },
    { meanwhile: 'another person signs in', next: OTHER, stays: true },
  ])('$meanwhile: only the deleted account goes to the login', async ({ next, stays }) => {
    const signedIn = async (id: string) => {
      await backend.signIn({ id });
      useAuthStore.setState({ user: { id } as never, isAuthenticated: true });
    };
    backend.onFunction('delete-account', async () => {
      if (next !== ME) await signedIn(next);
      return json({ success: true });
    });
    await signedIn(ME);
    await renderScreen(SettingsScreen);
    await press(queryAllButtons(new RegExp(tr('profile.delete_account')))[0]!);
    const buttons = vi.mocked(Alert.alert).mock.calls[0]![2] as { style?: string; onPress?: () => Promise<void> }[];
    await act(async () => buttons.find((b) => b.style === 'destructive')!.onPress!());
    expect(useAuthStore.getState().isAuthenticated).toBe(stays);
    expect((await getSupabaseClient().auth.getSession()).data.session?.user.id).toBe(stays ? next : undefined);
    useAuthStore.getState().reset();
  });
});

// Apple wants its permission revoked when the account is deleted: the server needs a code of Apple's sheet.
describe('rider settings: Eliminar cuenta, for an account with Apple', () => {
  const deletions = () => backend.requests.filter((r) => r.path.startsWith('/functions/v1/delete-account'));
  type AlertButton = { style?: string; onPress?: () => void };

  /** Taps "Eliminar cuenta" and confirms. Does not wait for the deletion: the Apple step can stop it. */
  async function confirmDeletion(apple = 'revoked') {
    backend.onPath('/auth/v1/', () => json({}));
    backend.onFunction('delete-account', () => json({ success: true, apple }));
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111', providers: ['phone', 'apple'] });
    await renderScreen(SettingsScreen);
    await press(queryAllButtons(new RegExp(tr('profile.delete_account')))[0]!);
    await tapInAlert('destructive');
  }
  async function tapInAlert(style: string) {
    const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2] as AlertButton[];
    await act(async () => void buttons.find((b) => b.style === style)!.onPress!());
    await flush();
  }

  it('sends the code of the Apple sheet, with no other question', async () => {
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValueOnce(true);
    vi.mocked(AppleAuthentication.signInAsync).mockResolvedValueOnce({ authorizationCode: 'c.0.abc' } as never);
    await confirmDeletion();
    await waitFor(() => expect(deletions()).toHaveLength(1), 3000);
    expect(deletions()[0]!.body).toEqual({ apple: { code: 'c.0.abc', app: 'client' } });
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('says how to remove TriciGo from Apple when the server could not', async () => {
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValueOnce(true);
    vi.mocked(AppleAuthentication.signInAsync).mockResolvedValueOnce({ authorizationCode: 'c.0.abc' } as never);
    await confirmDeletion('failed');
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith(tr('profile.apple_revoke_title'), tr('profile.apple_revoke_after')), 3000);
    expect(deletions()).toHaveLength(1);
  });

  it('without a code, says how to remove TriciGo from Apple, and deletes only if confirmed', async () => {
    await confirmDeletion();
    await waitFor(
      () => expect(Alert.alert).toHaveBeenLastCalledWith(tr('profile.apple_revoke_title'), tr('profile.apple_revoke_msg'), expect.any(Array), expect.any(Object)),
      3000,
    );
    await tapInAlert('cancel');
    expect(deletions()).toHaveLength(0);

    await press(queryAllButtons(new RegExp(tr('profile.delete_account')))[0]!);
    await tapInAlert('destructive');
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(4), 3000);
    await tapInAlert('destructive');
    await waitFor(() => expect(deletions()).toHaveLength(1), 3000);
    expect(deletions()[0]!.body).toEqual({});
  });
});

// TG-73: the switch said "on" while the phone blocked every notification.
describe('rider settings: notifications blocked by the phone', () => {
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
    expect(screenText()).not.toContain(tr('profile.notif_rides'));
    await press(getButton(OPEN_SETTINGS));
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });

  it('comes back on when the rider returns with the permission', async () => {
    phoneSays('denied');
    await renderScreen(SettingsScreen);
    expect(isOn()).toBe(false);
    phoneSays('granted');
    await backToFront();

    expect(isOn()).toBe(true);
    expect(screenText()).not.toContain(tr('profile.notif_phone_off'));
    expect(queryAllButtons(OPEN_SETTINGS)).toHaveLength(0);
  });

  it('stays off when the rider had turned it off', async () => {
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
    register.mockResolvedValueOnce('denied');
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
    register.mockImplementationOnce(async () => {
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

describe('rider notification categories', () => {
  const read = '/rest/v1/rpc/ensure_notification_preferences';
  const update = '/rest/v1/notification_preferences';
  const categories = [
    ['rides', 'ride_updates'],
    ['chat', 'chat_messages'],
    ['wallet', 'payment_updates'],
    ['promos', 'promotions'],
  ] as const;
  const allOn = { ride_updates: true, chat_messages: true, payment_updates: true, promotions: true };
  const control = (name: string) => getSwitch(tr(`profile.notif_${name}`));
  const stored = (name: string) => AsyncStorage.getItem(`@tricigo/notif_${name}`);
  const writes = () => backend.requests.filter(r => r.method === 'PATCH');

  const promos = () => control('promos');
  const unavailable = () => json({ message: 'Unavailable' }, { status: 503 });

  async function expectPromos(enabled: boolean) {
    await flush();
    expect({ checked: promos().checked, stored: await stored('promos') })
      .toEqual({ checked: enabled, stored: String(enabled) });
  }

  // TG-181: release each PATCH independently of the order of the taps.
  async function startPromoChanges(initial: boolean, count: number) {
    const replies: ((response: Response) => void)[] = [];
    backend.onPath(read, () => json({ ...allOn, promotions: initial }));
    backend.onPath(update, ({ body }) => {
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
    await toggle(control('rides'));
    await reply(1, json({ promotions: initial }));
    await reply(2, json({ promotions: !initial }));
    await reply(0, unavailable());
    await expectPromos(!initial);
    expect(control('rides').checked).toBe(false);
    expect(await stored('rides')).toBe('false');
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
    await reply(2, unavailable());
    await expectPromos(false);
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

  it.each(categories)('turning off %s only changes %s for the current rider', async (name, column) => {
    backend.onPath(read, () => json(allOn));
    backend.onPath(update, () => json({ ...allOn, [column]: false }));
    await renderScreen(SettingsScreen);
    await toggle(control(name));

    expect(writes()).toHaveLength(1);
    const request = writes()[0]!;
    const url = new URL(request.path, 'https://example.invalid');
    expect(url.pathname).toBe(update);
    expect(url.searchParams.get('user_id')).toBe(`eq.${useAuthStore.getState().user!.id}`);
    expect(request.body).toEqual({ [column]: false, updated_at: expect.any(String) });
    for (const [key] of categories) {
      expect(control(key).checked).toBe(key !== name);
      expect(await stored(key)).toBe(String(key !== name));
    }
  });

  function holdRead() {
    let finish!: (response: Response) => void;
    const response = new Promise<Response>(resolve => { finish = resolve; });
    backend.onPath(read, () => response);
    return async () => {
      await act(async () => finish(json(allOn)));
      await flush();
    };
  }

  it('shows the stored value until the account preferences arrive', async () => {
    await AsyncStorage.setItem('@tricigo/notif_chat', 'false');
    const finish = holdRead();
    await renderScreen(SettingsScreen);
    expect(control('chat').checked).toBe(false);
    await finish();
    expect(control('chat').checked).toBe(true);
    expect(await stored('chat')).toBe('true');
    expect(writes()).toHaveLength(0);
  });

  it('ignores an earlier account read when the rider has already changed the switch', async () => {
    const finish = holdRead();
    backend.onPath(update, () => json({ ...allOn, promotions: false }));
    await renderScreen(SettingsScreen);
    await toggle(control('promos'));
    await finish();
    expect(control('promos').checked).toBe(false);
    expect(await stored('promos')).toBe('false');
    expect(writes()).toHaveLength(1);
  });

  it('restores a declined category and its device key after a rejected opt-in', async () => {
    backend.onPath(read, () => json({ ...allOn, promotions: false }));
    backend.onPath(update, () => json({ message: 'Unavailable' }, { status: 503 }));
    await renderScreen(SettingsScreen);
    expect(control('promos').checked).toBe(false);
    await toggle(control('promos'));
    expect(writes()[0]?.body).toMatchObject({ promotions: true });
    expect(control('promos').checked).toBe(false);
    expect(await stored('promos')).toBe('false');
    expect(control('wallet').checked).toBe(true);
    expect(await stored('wallet')).toBe('true');
  });
});

// TG-335: a passenger focusing a switch did not hear the explanation written
// next to it, nor why the phone blocks notifications.
describe('rider settings: switch hints', () => {
  let backToFront: () => Promise<void>;
  beforeEach(() => {
    nativeSwitch.clear();
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }) as never);
    backToFront = async () => {
      await act(async () => listeners.forEach((listener) => listener('active')));
      await flush();
    };
    useAuthStore.setState({
      user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'Ana Pérez', marketing_opt_in: true } as never,
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const text = (key: string) => i18n.t(key, { ns: 'common' });
  const native = (key: string) => {
    const got = nativeSwitch.get(text(key));
    if (!got) throw new Error(`no native switch named ${text(key)}`);
    return got;
  };

  /** The visible explanation is on screen and is also the switch's hint; the state matches the control. */
  function expectHint(labelKey: string, hintKey: string) {
    expect(screenText()).toContain(text(hintKey));
    expect(native(labelKey).hint).toBe(text(hintKey));
    const sw = getSwitch(text(labelKey));
    expect(native(labelKey).value).toBe(sw.checked);
    expect(!!native(labelKey).disabled).toBe(sw.disabled);
  }

  it.each(['es', 'en', 'pt'])('every switch with an explanation carries it as its hint in %s', async (lang) => {
    await i18n.changeLanguage(lang);
    phoneSays('denied');
    await renderScreen(SettingsScreen);
    await flush();

    expectHint('profile.notifications_toggle', 'profile.notif_phone_off');
    expectHint('profile.map_detail', 'profile.map_detail_desc');
    expectHint('profile.notif_sms', 'profile.notif_sms_desc');
    expectHint('profile.marketing_settings_title', 'profile.marketing_settings_subtitle');
  });

  it('drops the blocked warning when the permission comes back, and brings it back when it goes', async () => {
    phoneSays('denied');
    await renderScreen(SettingsScreen);
    await flush();
    expect(native('profile.notifications_toggle').hint).toBe(text('profile.notif_phone_off'));

    phoneSays('granted');
    await backToFront();
    expect(getSwitch(text('profile.notifications_toggle')).checked).toBe(true);
    expect(native('profile.notifications_toggle').hint).toBeUndefined();
    expect(native('profile.notifications_toggle').value).toBe(true);
    // An ordinary category has no explanation, so no hint.
    expect(native('profile.notif_rides').hint).toBeUndefined();

    phoneSays('denied');
    await backToFront();
    expect(native('profile.notifications_toggle').hint).toBe(text('profile.notif_phone_off'));
  });

  it('has no email row, and so no hint, while the consent is unknown', async () => {
    useAuthStore.setState({
      user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'Ana Pérez' } as never,
    });
    await renderScreen(SettingsScreen);
    await flush();
    expect(nativeSwitch.has(text('profile.marketing_settings_title'))).toBe(false);
    expect(native('profile.notifications_toggle').hint).toBeUndefined();
  });
});
