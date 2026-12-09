// ============================================================
// Rider profile and settings, TG-93.
//
// "Viajes recurrentes" was in the menu even with recurring_rides_enabled off,
// and its screen then said the feature is not available. The appearance card
// only offered light or dark, so whoever touched it lost "follow the phone".
// The SMS row said it only arrives "cuando no tengas conexión", but the SMS is
// sent whether or not the phone is online.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Appearance } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';
import ProfileScreen from '../../../app/(tabs)/profile';
import SettingsScreen from '../../../app/profile/settings';

const flags = vi.hoisted(() => ({ recurring: false }));
vi.mock('@tricigo/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/api')>();
  return {
    ...actual,
    // The real hook caches a flag for 5 minutes across renders, so two tests
    // with the flag in different states would read the first one's value.
    useFeatureFlag: (key: string, defaultValue = false) =>
      key === 'recurring_rides_enabled' ? flags.recurring : defaultValue,
  };
});

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  flags.recurring = false;
  themeStore.setState({ mode: 'light', resolvedScheme: 'light', contextMode: 'standard' });
  useAuthStore.setState({
    user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'Ana Pérez' } as never,
    isAuthenticated: true,
    isLoading: false,
  });
});

const RECURRING = 'Viajes recurrentes';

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

describe('rider profile: appearance', () => {
  it('offers Automático, Claro and Oscuro', async () => {
    await renderScreen(ProfileScreen);
    expect(getRadio(tr('profile.theme_auto')).getAttribute('aria-checked')).toBe('false');
    expect(getRadio(tr('profile.theme_light')).getAttribute('aria-checked')).toBe('true');
    expect(getRadio(tr('profile.theme_dark')).getAttribute('aria-checked')).toBe('false');
  });

  it('Automático follows the phone, also coming from Claro on a phone in dark mode', async () => {
    vi.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    await renderScreen(ProfileScreen);

    await press(getRadio(tr('profile.theme_auto')));

    expect(themeStore.getState().mode).toBe('system');
    expect(themeStore.getState().resolvedScheme).toBe('dark');
    expect(await AsyncStorage.getItem('@tricigo/theme_mode')).toBe('system');
    expect(getRadio(tr('profile.theme_auto')).getAttribute('aria-checked')).toBe('true');

    // And keeps following it when the phone changes.
    themeStore.getState().setSystemScheme('light');
    expect(themeStore.getState().resolvedScheme).toBe('light');
  });

  it('Oscuro stays dark whatever the phone says', async () => {
    vi.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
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
