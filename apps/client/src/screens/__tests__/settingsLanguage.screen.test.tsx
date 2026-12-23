import { setOnlineStatus } from '@tricigo/api';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import type { User } from '@tricigo/types';
import { resumeProfileLanguage } from '@/lib/profilePreferences';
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

function emailSwitch(): HTMLInputElement {
  const label = i18n.t('common:profile.marketing_settings_title');
  const element = document.querySelector(`[aria-label="${label}"]`);
  const input = element instanceof HTMLInputElement ? element : element?.querySelector('input');
  if (!input || input.type !== 'checkbox') throw new Error(`Expected an email switch named ${label}`);
  return input;
}

async function changeEmailConsent() {
  await act(async () => emailSwitch().click());
  await flush();
}

async function chooseEnglish() {
  await press(getButton(es.row));
  await press(option(en));
}

function profileWithConsent(optIn: boolean, pendingLanguage?: Promise<Response>) {
  const initial = { ...rider, marketing_opt_in: optIn };
  useAuthStore.getState().setUser(initial);
  // The service returns the full profile, including fields changed by earlier writes.
  let current = initial;
  backend.onPath(users, req => {
    if (req.method !== 'PATCH') return json({ sms_notifications_enabled: false });
    if (pendingLanguage && (req.body as Partial<User>).preferred_language) return pendingLanguage;
    current = Object.assign({}, current, req.body);
    return json(current);
  });
}

describe('rider language and email consent', () => {
  it.each([true, false])('keeps consent set to %s when changing language afterwards', async optIn => {
    profileWithConsent(!optIn);
    await renderScreen(SettingsScreen);
    await changeEmailConsent();
    expect(emailSwitch().checked).toBe(optIn);
    await chooseEnglish();

    expect(writes()).toEqual([
      { path: users, id: `eq.${rider.id}`, body: { marketing_opt_in: optIn, marketing_opt_in_source: 'settings' } },
      { path: users, id: `eq.${rider.id}`, body: { preferred_language: 'en' } },
    ]);
    expect(emailSwitch().checked).toBe(optIn);
    expect(useAuthStore.getState().user).toMatchObject({ marketing_opt_in: optIn, preferred_language: 'en' });
    await expectLocalChoice(en);
  });

  it.each([true, false])('keeps a confirmed email choice of %s after an earlier language save fails', async optIn => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    profileWithConsent(!optIn, pending);
    await renderScreen(SettingsScreen);
    await chooseEnglish();
    await expectLocalChoice(en);
    await changeEmailConsent();
    expect(emailSwitch().checked).toBe(optIn);
    expect(useAuthStore.getState().user?.marketing_opt_in).toBe(optIn);

    await act(async () => finish(json({ message: 'Unavailable' }, { status: 503 })));
    await flush();
    expect(writes().map(r => r.body)).toEqual([
      { preferred_language: 'en' },
      { marketing_opt_in: optIn, marketing_opt_in_source: 'settings' },
    ]);
    expect(emailSwitch().checked).toBe(optIn);
    expect(useAuthStore.getState().user?.marketing_opt_in).toBe(optIn);
    await expectLocalChoice(en);
  });
});

describe('TG-179 language synchronization after connectivity returns', () => {
  async function firstSaveFails() {
    let failed = false;
    backend.onPath(users, req => {
      if (req.method !== 'PATCH') return json({ sms_notifications_enabled: false });
      if (!failed) {
        failed = true;
        return json({ message: 'Unavailable' }, { status: 503 });
      }
      return json(Object.assign({}, rider, req.body));
    });
    const screen = await renderScreen(SettingsScreen);
    await chooseEnglish();
    await flush();
    await expectLocalChoice(en);
    expect(useAuthStore.getState().user?.preferred_language).toBe(es.code);
    expect(writes()).toEqual([languagePatch(en)]);
    return screen;
  }

  function languagePatch(lang: Language) {
    return { path: users, id: `eq.${rider.id}`, body: { preferred_language: lang.code } };
  }

  async function reconnect() {
    // Same application-level signal that AppProviders sends on network changes.
    for (const online of [false, true, true]) {
      await act(async () => setOnlineStatus(online));
      await flush();
    }
  }

  it('does not replay a stale choice over a later confirmed language', async () => {
    await firstSaveFails();
    await press(getButton(en.row));
    await press(option(pt));
    await waitFor(() => expect(useAuthStore.getState().user?.preferred_language).toBe(pt.code));
    await reconnect();
    expect(writes()).toEqual([languagePatch(en), languagePatch(pt)]);
    await expectLocalChoice(pt);
    expect(useAuthStore.getState().user?.preferred_language).toBe(pt.code);
  });

  it('does not send the previous account’s failed language after switching users', async () => {
    const screen = await firstSaveFails();
    await screen.unmount();
    const other = { ...rider, id: '22222222-2222-4222-8222-222222222222' };
    useAuthStore.getState().setUser(other);
    await renderScreen(SettingsScreen);
    await reconnect();
    expect(writes()).toEqual([languagePatch(en)]);
    expect(useAuthStore.getState().user).toMatchObject({ id: other.id, preferred_language: es.code });
  });

  it('retries the last failed choice once after a remount', async () => {
    const screen = await firstSaveFails();
    await screen.unmount();
    await renderScreen(SettingsScreen);
    await expectLocalChoice(en);
    await reconnect();
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()).toEqual([languagePatch(en), languagePatch(en)]);
    await waitFor(() => expect(useAuthStore.getState().user?.preferred_language).toBe(en.code));
    await expectLocalChoice(en);
  });
});

describe('TG-179 confirmed profile fields during delayed saves', () => {
  for (const remount of [false, true]) {
    for (const first of ['language', 'email'] as const) {
      it.each([true, false])(`preserves consent %s and English with late ${first}, remount=${remount}`, async optIn => {
        const initial = { ...rider, marketing_opt_in: !optIn };
        useAuthStore.getState().setUser(initial);
        let release!: () => void;
        const delayed = new Promise<void>(resolve => { release = resolve; });
        let current = initial;
        let patchCount = 0;
        backend.onPath(users, async req => {
          if (req.method !== 'PATCH') return json({ sms_notifications_enabled: false });
          // Capture each committed row before delaying its response.
          const committed = Object.assign({}, current, req.body);
          current = committed;
          if (++patchCount === 1) await delayed;
          return json(committed);
        });

        const screen = await renderScreen(SettingsScreen);
        const languageFirst = first === 'language';
        await (languageFirst ? chooseEnglish() : changeEmailConsent());
        expect(patchCount).toBe(1);
        if (remount) {
          await screen.unmount();
          await renderScreen(SettingsScreen);
        }
        await (languageFirst ? changeEmailConsent() : chooseEnglish());
        expect(patchCount).toBe(2);
        await expectLocalChoice(en);
        // Only the second operation is confirmed at this point.
        if (languageFirst) {
          expect(emailSwitch().checked).toBe(optIn);
          expect(useAuthStore.getState().user?.marketing_opt_in).toBe(optIn);
        } else {
          expect(useAuthStore.getState().user?.preferred_language).toBe('en');
        }

        await act(async () => release());
        await flush();
        await expectLocalChoice(en);
        expect(current).toMatchObject({ marketing_opt_in: optIn, preferred_language: 'en' });
        expect.soft(emailSwitch().checked).toBe(optIn);
        expect.soft(useAuthStore.getState().user).toMatchObject({
          marketing_opt_in: optIn, preferred_language: 'en',
        });
      });
    }
  }
});

describe('TG-179 saves in order across settings screens', () => {
  it.each([true, false])('keeps only the final choice even when the first save succeeds=%s', async succeeds => {
    let resolve!: (response: Response) => void;
    const held = new Promise<Response>(done => { resolve = done; });
    backend.onPath(users, req => {
      if (req.method !== 'PATCH') return json({});
      return writes().length === 1 ? held : json({ ...rider, ...req.body as object });
    });
    const screen = await renderScreen(SettingsScreen);
    await chooseEnglish();
    await screen.unmount();
    await renderScreen(SettingsScreen);
    await press(getButton(en.row));
    await press(option(pt));
    await press(getButton(pt.row));
    await press(option(es));
    await expectLocalChoice(es);
    const before = writes().length;
    await act(async () => resolve(succeeds ? json({ ...rider, preferred_language: 'en' }) : json({}, { status: 503 })));
    await flush();
    expect(before).toBe(1);
    expect(writes().map(write => write.body)).toEqual([{ preferred_language: 'en' }, { preferred_language: 'es' }]);
    expect(useAuthStore.getState().user?.preferred_language).toBe('es');
  });

  it('never applies a response from a previous rider', async () => {
    let resolve!: (response: Response) => void;
    const held = new Promise<Response>(done => { resolve = done; });
    backend.onPath(users, req => req.method === 'PATCH' ? held : json({}));
    await renderScreen(SettingsScreen);
    await chooseEnglish();
    const other = { ...rider, id: '22222222-2222-4222-8222-222222222222' };
    await act(async () => useAuthStore.getState().setUser(other));
    await act(async () => resolve(json({ ...rider, preferred_language: 'en' })));
    await flush();
    expect(useAuthStore.getState().user).toMatchObject({ id: other.id, preferred_language: 'es' });
  });
});

describe('TG-179 local persistence and reconnect', () => {
  it.each(['same', 'different', 'older'])('resumes only an owned pending choice at startup (%s)', async mode => {
    const owner = mode === 'different' ? 'another-user' : rider.id;
    await AsyncStorage.setItem(key, mode === 'older' ? 'pt' : 'en');
    await AsyncStorage.setItem('tricigo_language_pending', JSON.stringify({ owner, language: 'en' }));
    await resumeProfileLanguage(rider.id);
    await flush();
    expect(writes().map(write => write.body)).toEqual(mode === 'same' ? [{ preferred_language: 'en' }] : []);
    expect(await AsyncStorage.getItem('tricigo_language_pending')).toBeNull();
  });

  it('serializes device writes even when the first save is slow', async () => {
    const original = AsyncStorage.setItem.bind(AsyncStorage);
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const save = vi.spyOn(AsyncStorage, 'setItem').mockImplementation(async (k, v) => {
      if (k === key && v === 'en') await gate;
      return original(k, v);
    });
    try {
      await renderScreen(SettingsScreen);
      await chooseEnglish();
      await press(getButton(en.row));
      await press(option(pt));
      expect(i18n.language).toBe('pt');
      finish();
      await flush();
      await expectLocalChoice(pt);
    } finally {
      finish();
      save.mockRestore();
    }
  });

  it('sends the newer choice after an older retry finishes', async () => {
    let release!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    backend.onPath(users, req => {
      if (req.method !== 'PATCH') return json({});
      if (writes().length === 1) return json({}, { status: 503 });
      if (writes().length === 2) return held;
      return json({ ...rider, ...req.body as object });
    });
    await renderScreen(SettingsScreen);
    await chooseEnglish();
    setOnlineStatus(false);
    setOnlineStatus(true);
    await waitFor(() => expect(writes()).toHaveLength(2));
    await press(getButton(en.row));
    await press(option(pt));
    await act(async () => release(json({ ...rider, preferred_language: 'en' })));
    await flush();
    expect(writes().map(w => w.body)).toEqual(['en', 'en', 'pt'].map(preferred_language => ({ preferred_language })));
    expect(useAuthStore.getState().user?.preferred_language).toBe('pt');
    await expectLocalChoice(pt);
  });
});
