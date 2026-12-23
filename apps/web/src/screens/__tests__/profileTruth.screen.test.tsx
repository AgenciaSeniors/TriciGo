// ============================================================
// Profile pages of the web that did not say the truth (TG-136).
//
// - /profile/edit: the phone was an editable field that only wrote
//   user_metadata and answered "Guardado"; and the name said "Guardado" even
//   when the server refused it.
// - /profile: an account without an email showed no phone, and the level in
//   lower case and untranslated ("Nivel bronce").
// - /profile/settings: the notification switches are the app's, not the site's.
// - /profile/devices: "sign out everywhere" also ends the sessions the list
//   does not show, and a failure read as done.
// - /profile/ride-preferences: quiet mode and "conversation welcome" at once.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const USER = '11111111-1111-4111-8111-111111111111';
const PHONE = '+5355512345';
const DISPLAY_PHONE = '+53 5551 2345';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/profile',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@tricigo/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/api')>()),
  useFeatureFlag: () => true,
}));

import ProfilePage from '@/app/profile/page';
import EditProfilePage from '@/app/profile/edit/page';
import SettingsPage from '@/app/profile/settings/page';
import DevicesPage from '@/app/profile/devices/page';
import RidePreferencesPage from '@/app/profile/ride-preferences/page';

vi.setConfig({ testTimeout: 20_000 });

let backend: FakeSupabase;
let userRow: Record<string, unknown>;
let failUserPatch: boolean;
let userPatches: Record<string, unknown>[];
let metadataWrites: { data?: Record<string, unknown> }[];

beforeEach(async () => {
  localStorage.clear();
  userRow = { id: USER, phone: PHONE, full_name: 'Ana Pérez', level: 'bronce' };
  failUserPatch = false;
  userPatches = [];
  metadataWrites = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/users', (req: FakeRequest) => {
    if (req.method === 'PATCH') {
      if (failUserPatch) return json({ message: 'boom', code: 'XX000' }, { status: 500 });
      userPatches.push(req.body as Record<string, unknown>);
      Object.assign(userRow, req.body);
    }
    return restRowsResponse(req, [userRow]);
  });
  await backend.signIn({ id: USER, phone: PHONE });
  backend.onPath('/auth/v1/user', (req: FakeRequest) => {
    if (req.method === 'PUT') metadataWrites.push(req.body as { data?: Record<string, unknown> });
    return json({ id: USER, aud: 'authenticated', role: 'authenticated', phone: PHONE.slice(1), user_metadata: {}, app_metadata: {} });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('web /profile/edit', () => {
  async function openEdit() {
    await renderScreen(EditProfilePage);
    await waitFor(() => expect(phoneField().value).toBe(DISPLAY_PHONE));
  }
  function phoneField(): HTMLInputElement {
    const el = document.getElementById('pe-phone');
    if (!(el instanceof HTMLInputElement)) throw new Error('no phone field');
    return el;
  }
  function nameField(): HTMLInputElement {
    return document.getElementById('pe-name') as HTMLInputElement;
  }

  it("shows the account's phone as read-only and says it is not changed here", async () => {
    await openEdit();
    expect(phoneField().readOnly).toBe(true);
    expect(screenText()).toContain(tr('web.phone_locked_hint'));
  });

  it('saves the name and never writes a phone', async () => {
    await openEdit();
    await typeInto(nameField(), 'Ana Gómez');
    await press(getButton(tr('web.save_changes')));
    await waitFor(() => getByText(tr('web.saved')));
    expect(userPatches).toEqual([{ full_name: 'Ana Gómez' }]);
    expect(metadataWrites.map((w) => w.data)).toEqual([{ full_name: 'Ana Gómez' }]);
  });

  it('does not say "Guardado" when the server refuses the name', async () => {
    await openEdit();
    failUserPatch = true;
    await typeInto(nameField(), 'Ana Gómez');
    await press(getButton(tr('web.save_changes')));
    await waitFor(() => expect(getButton(tr('web.save_changes'))).toBeTruthy());
    expect(screenText()).not.toContain(tr('web.saved'));
    expect(metadataWrites).toEqual([]);
  });

  it('another account that signs in between the two requests keeps its own name', async () => {
    await openEdit();
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/users', (req: FakeRequest) => (req.method === 'PATCH'
      ? new Promise<Response>((resolve) => { release = () => resolve(restRowsResponse(req, [userRow])); })
      : restRowsResponse(req, [userRow])));
    await typeInto(nameField(), 'Ana Gómez');
    await press(getButton(tr('web.save_changes')));
    await waitFor(() => expect(release).toBeDefined());
    // Beto signs in, in another tab.
    await act(async () => { await backend.signIn({ id: '99999999-9999-4999-8999-999999999999', phone: '+5355510000' }); });
    await act(async () => { release!(); });
    await flush();
    // What goes by the session would have been written on Beto's account.
    expect(backend.requests.filter((r) => r.method === 'PUT' && r.path.startsWith('/auth/v1/user'))).toEqual([]);
  });

  // #2063, B2: "Guardado" stayed over a name that was typed while the first one was being saved.
  describe('what is typed while it is being saved', () => {
    const emailField = () => document.getElementById('pe-email') as HTMLInputElement;
    const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent);
    let release: (() => void) | undefined;
    beforeEach(() => {
      release = undefined;
      backend.onPath('/rest/v1/users', (req: FakeRequest) => {
        if (req.method !== 'PATCH') return restRowsResponse(req, [userRow]);
        userPatches.push(req.body as Record<string, unknown>);
        return new Promise<Response>((resolve) => { release = () => resolve(restRowsResponse(req, [userRow])); });
      });
    });
    const answer = async () => {
      await waitFor(() => expect(release).toBeDefined());
      const now = release!;
      release = undefined;
      await act(async () => { now(); });
    };

    it('is never called saved, and saving again does', async () => {
      await openEdit();
      await typeInto(nameField(), 'Alicia');
      await press(getButton(tr('web.save_changes')));
      await waitFor(() => expect(release).toBeDefined());
      await typeInto(nameField(), 'Alicia Gómez');
      await answer();
      await waitFor(() => expect(alerts()).toEqual([tr('web:account.profile_changed_while_saving')]));
      expect(userPatches).toEqual([{ full_name: 'Alicia' }]);
      expect(nameField().value).toBe('Alicia Gómez');
      expect(screenText()).not.toContain(tr('web.saved'));

      await press(getButton(tr('web.save_changes')));
      await answer();
      await waitFor(() => getByText(tr('web.saved')));
      expect(userPatches).toEqual([{ full_name: 'Alicia' }, { full_name: 'Alicia Gómez' }]);
      expect(alerts()).toEqual([]);
    });

    it('typed and put back as it was sent, is saved', async () => {
      await openEdit();
      await typeInto(nameField(), 'Alicia');
      await press(getButton(tr('web.save_changes')));
      await typeInto(nameField(), 'Alicia G');
      await typeInto(nameField(), 'Alicia');
      await answer();
      await waitFor(() => getByText(tr('web.saved')));
    });

    it('says where the link went, also when the address is another one by then', async () => {
      backend.onFunction('add-email-with-verification', () => json({ success: true }));
      await openEdit();
      await typeInto(emailField(), 'ana@example.com');
      await press(getButton(tr('web.save_changes')));
      await waitFor(() => expect(release).toBeDefined());
      await typeInto(emailField(), 'otra@example.com');
      await answer();
      await waitFor(() => expect(alerts()).toEqual([`${tr('web.email_confirm_sent', { email: 'ana@example.com' })} ${tr('web:account.profile_changed_while_saving')}`]));
    });

    it('an address that was refused is not blamed on the one typed after it', async () => {
      backend.onFunction('add-email-with-verification', () => json({ error: 'email_already_taken' }, { status: 409 }));
      await openEdit();
      await typeInto(emailField(), 'ana@example.com');
      await press(getButton(tr('web.save_changes')));
      await waitFor(() => expect(release).toBeDefined());
      await typeInto(emailField(), 'ana.perez@example.com');
      await answer();
      await waitFor(() => expect(alerts()).toEqual([`ana@example.com: ${tr('web.email_taken')}`]));
      expect(emailField().getAttribute('aria-invalid')).toBeNull();
    });
  });

  it('offers to confirm a phone when the account has none', async () => {
    userRow.phone = null;
    await backend.signIn({ id: USER });
    await renderScreen(EditProfilePage);
    const link = await waitFor(() => getByText(tr('web.phone_confirm_link')));
    expect(link.closest('a')?.getAttribute('href')).toBe('/verify-phone');
  });
});

describe('web /profile', () => {
  it('shows the phone of an account without an email', async () => {
    await renderScreen(ProfilePage);
    await waitFor(() => expect(screenText()).toContain(DISPLAY_PHONE));
  });

  it('shows the new phone when the open session still has the old one', async () => {
    userRow.phone = '+5355599999';
    await renderScreen(ProfilePage);
    await waitFor(() => expect(screenText()).toContain('+53 5559 9999'));
    expect(screenText()).not.toContain(DISPLAY_PHONE);
  });

  it('shows the translated level', async () => {
    await renderScreen(ProfilePage);
    await waitFor(() => expect(screenText()).toContain('Nivel Bronce'));
  });
});

describe('web /profile/settings', () => {
  it("says the notification switches are the app's and explains the mixed payment", async () => {
    await renderScreen(SettingsPage);
    await waitFor(() => expect(screenText()).toContain(tr('web.notifications_app_hint')));
    expect(screenText()).not.toContain('Notificaciones push');
    expect(screenText()).not.toContain('Recibos y promociones');
    expect(screenText()).toContain(tr('web.payment_mixed_hint'));
  });

  // TG-93: nothing on the server reads the language, and only the campaign emails the consent.
  it('says the language is the one of the site and the consent only for email', async () => {
    userRow.marketing_opt_in = true;
    await renderScreen(SettingsPage);
    expect(screenText()).toContain('Cambia los textos del sitio. Las notificaciones, los SMS y los correos que te enviamos llegan en español.');
    await waitFor(() => expect(screenText()).toContain('Novedades por correo'));
    expect(screenText()).not.toMatch(/WhatsApp/);
  });
});

describe('web /profile/devices', () => {
  const PHONE_ROW = { id: 'd1', device_id: 'phone-1', platform: 'android', model: 'Pixel 6a', os_version: '14', app_version: '1.8.1', first_seen_at: '2026-12-01T12:00:00Z', last_seen_at: '2026-12-08T12:00:00Z' };
  const BROWSER_ROW = { ...PHONE_ROW, id: 'd2', device_id: 'browser-1', platform: 'web', os_version: 'Win32', model: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36' };

  it('says that this browser is signed in without being on the list', async () => {
    backend.onPath('/rest/v1/user_known_devices', (req) => restRowsResponse(req, [PHONE_ROW]));
    await renderScreen(DevicesPage);
    await waitFor(() => expect(screenText()).toContain('Pixel 6a'));
    expect(screenText()).toMatch(/Este navegador \(.+\) tiene tu sesión abierta y no aparece en la lista/);
    expect(screenText()).toContain(tr('web.sign_out_all_hint'));
  });

  it('names a browser instead of printing its user agent', async () => {
    localStorage.setItem('tricigo_device_id', 'browser-1');
    backend.onPath('/rest/v1/user_known_devices', (req) => restRowsResponse(req, [BROWSER_ROW]));
    await renderScreen(DevicesPage);
    await waitFor(() => expect(screenText()).toContain('Chrome en Windows'));
    expect(screenText()).toContain(tr('devices.this_device'));
    expect(screenText()).not.toContain('Mozilla');
    expect(screenText()).not.toContain('no aparece en la lista.');
  });

  it('asks with the unlisted devices in the question, and says it when signing out fails', async () => {
    const confirm = vi.fn((_text?: string) => true);
    const alert = vi.fn((_text?: string) => undefined);
    vi.stubGlobal('confirm', confirm);
    vi.stubGlobal('alert', alert);
    backend.onPath('/auth/v1/logout', () => json({ message: 'boom' }, { status: 500 }));
    await renderScreen(DevicesPage);
    await press(await waitFor(() => getButton(tr('devices.sign_out_all_button'))));
    // The page's own dialog asks, and the error shows on the page (TG-135).
    const asked = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[role="alertdialog"]');
      if (!el) throw new Error('no dialog');
      return el;
    });
    expect(asked.textContent).toContain(tr('web.sign_out_all_confirm'));
    await press(asked.querySelectorAll<HTMLElement>('button')[1]!);
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(tr('web.sign_out_all_error')));
    expect(confirm).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(getButton(tr('devices.sign_out_all_button'))).toBeTruthy();
  });
});

describe('web /profile/ride-preferences', () => {
  const isOn = (name: string) => getButton(name).getAttribute('aria-checked') === 'true';

  beforeEach(() => {
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  });

  it('quiet mode and "conversation welcome" are never on together', async () => {
    const saved: unknown[] = [];
    backend.onPath('/rest/v1/customer_profiles', (req: FakeRequest) => {
      if (req.method === 'PATCH') saved.push((req.body as { ride_preferences: unknown }).ride_preferences);
      return restRowsResponse(req, [{ id: 'cp1', user_id: USER, ride_preferences: { quiet_mode: true, luggage_trunk: true } }]);
    });
    const quiet = tr('preferences.quiet_mode');
    const talk = tr('preferences.conversation_ok');
    await renderScreen(RidePreferencesPage);
    await waitFor(() => expect(isOn(quiet)).toBe(true));

    await press(getButton(new RegExp(talk)));
    expect([isOn(quiet), isOn(talk)]).toEqual([false, true]);
    await waitFor(() => expect(saved).toEqual([{ quiet_mode: false, conversation_ok: true, luggage_trunk: true }]));

    await press(getButton(new RegExp(quiet)));
    expect([isOn(quiet), isOn(talk)]).toEqual([true, false]);
  });

  it('opens with quiet mode only when the app saved both, and saves it that way', async () => {
    const saved: unknown[] = [];
    backend.onPath('/rest/v1/customer_profiles', (req: FakeRequest) => {
      if (req.method === 'PATCH') saved.push((req.body as { ride_preferences: unknown }).ride_preferences);
      return restRowsResponse(req, [{ id: 'cp1', user_id: USER, ride_preferences: { quiet_mode: true, conversation_ok: true } }]);
    });
    await renderScreen(RidePreferencesPage);
    await waitFor(() => expect(isOn(tr('preferences.quiet_mode'))).toBe(true));
    expect(isOn(tr('preferences.conversation_ok'))).toBe(false);

    await press(getButton(new RegExp(tr('preferences.luggage_trunk'))));
    await waitFor(() => expect(saved).toEqual([{ quiet_mode: true, conversation_ok: false, luggage_trunk: true }]));
  });
});
