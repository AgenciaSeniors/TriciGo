import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import type { User } from '@tricigo/types';
import { applyStartupLanguage } from '@/lib/i18nStartup';
import { useAuthStore } from '@/stores/auth.store';
import SettingsScreen from '../../../app/profile/settings';

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const es = { code: 'es', name: 'Español', row: 'Idioma de la app' } as const;
const en = { code: 'en', name: 'English', row: 'App language' } as const;
const pt = { code: 'pt', name: 'Português', row: 'Idioma do app' } as const;
type Language = typeof es | typeof en | typeof pt;
const key = 'tricigo_language';
const users = '/rest/v1/users';
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/ensure_notification_preferences', () => json(null));
  backend.onPath('/rest/v1/customer_profiles', req => restRowsResponse(req, [
    { id: 'profile-1', user_id: rider.id, default_payment_method: 'cash' },
  ]));
  backend.onPath(users, req => req.method === 'GET'
    ? json({ sms_notifications_enabled: false })
    : json(Object.assign({}, rider, req.body)));
  useAuthStore.getState().setUser(rider);
});

function writes() {
  return backend.requests.filter(req => req.method === 'PATCH').map(req => {
    const url = new URL(req.path, 'https://example.invalid');
    return { path: url.pathname, id: url.searchParams.get('id'), body: req.body };
  });
}

function option(lang: Language) {
  const choices = document.querySelectorAll<HTMLElement>(`[role="radio"][aria-label="${lang.name}"]`);
  expect(choices).toHaveLength(1);
  return choices[0]!;
}

async function expectLocalChoice(lang: Language) {
  expect(i18n.language).toBe(lang.code);
  expect(getButton(lang.row).textContent).toContain(lang.name);
  expect(await AsyncStorage.getItem(key)).toBe(lang.code);
}

describe('TG-13 rider language picker', () => {
  it.each([
    { from: es, to: en },
    { from: en, to: pt },
    { from: pt, to: es },
  ])('persists a change from $from.name to $to.name', async ({ from, to }) => {
    await i18n.changeLanguage(from.code);
    useAuthStore.getState().setUser({ ...rider, preferred_language: from.code });
    const screen = await renderScreen(SettingsScreen);
    await press(getButton(from.row));

    // R2-13: inspecting the choices used to cycle to another language.
    for (const lang of [es, en, pt]) {
      const checked = option(lang).querySelector('[data-icon="Ionicons:checkmark"]');
      expect(Boolean(checked)).toBe(lang.code === from.code);
    }
    expect(i18n.language).toBe(from.code);
    expect(await AsyncStorage.getItem(key)).toBeNull();
    expect(writes()).toEqual([]);

    await press(option(to));
    await expectLocalChoice(to);
    expect(writes()).toEqual([
      { path: users, id: `eq.${rider.id}`, body: { preferred_language: to.code } },
    ]);
    await waitFor(() => expect(useAuthStore.getState().user?.preferred_language).toBe(to.code));

    await screen.unmount();
    await i18n.changeLanguage(from.code);
    await applyStartupLanguage(await AsyncStorage.getItem(key), from.code);
    await renderScreen(SettingsScreen);
    await expectLocalChoice(to);
  });

  it('does not write when the rider picks the current language', async () => {
    await renderScreen(SettingsScreen);
    await press(getButton(es.row));
    await press(option(es));
    expect(i18n.language).toBe(es.code);
    expect(await AsyncStorage.getItem(key)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('applies the choice before profile sync and keeps it after a failed write', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    backend.onPath(users, req => req.method === 'PATCH' ? pending : json({ sms_notifications_enabled: false }));
    await renderScreen(SettingsScreen);
    await press(getButton(es.row));
    await press(option(pt));
    expect(writes()).toHaveLength(1);
    await expectLocalChoice(pt);

    await act(async () => finish(json({ message: 'Unavailable' }, { status: 503 })));
    await flush();
    expect(useAuthStore.getState().user?.preferred_language).toBe(es.code);
    await expectLocalChoice(pt);
  });
});
