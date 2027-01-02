// ============================================================
// The web's forms say what is missing, and never use the browser's dialogs
// (TG-135).
//
// - F69 /profile/edit: an empty name or a bad email was an alert(); now the
//   error goes under its field and the button says what is missing.
// - F65 /profile/saved-locations: the edit and delete icons had no name, the
//   delete asked with confirm() and errors were an alert(); after saving, the
//   view stayed at the bottom of the page.
// - devices, recurring rides, trusted contacts and the company account: the
//   same, page by page.
// - V08 / V13 the company forms: a disabled "Enviar solicitud" at 1.10:1, a time
//   field that spilled out of its card, 13 px checkboxes.
// - V39 the avatar is the same on /profile and /profile/edit, and "Cambiar foto"
//   is 44 px tall.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const USER = '11111111-1111-4111-8111-111111111111';
const PHONE = '+5355512345';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// The saved-places map is Mapbox, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@tricigo/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/api')>()),
  useFeatureFlag: () => true,
}));

import ProfilePage from '@/app/profile/page';
import EditProfilePage from '@/app/profile/edit/page';
import SavedLocationsPage from '@/app/profile/saved-locations/page';
import DevicesPage from '@/app/profile/devices/page';
import RecurringRidesPage from '@/app/profile/recurring-rides/page';
import TrustedContactsPage from '@/app/profile/trusted-contacts/page';
import CorporatePage from '@/app/profile/corporate/page';
import CompanySignupPage from '@/app/empresas/registro/page';
import CorporateRequestForm from '@/app/profile/corporate/CorporateRequestForm';

import styles from '@/components/ui/ui.module.css';

vi.setConfig({ testTimeout: 30_000 });

let backend: FakeSupabase;
let alertSpy: ReturnType<typeof vi.fn>;
let confirmSpy: ReturnType<typeof vi.fn>;

function sent(method: string, path: string): FakeRequest[] {
  return backend.requests.filter((r) => r.method === method && r.path.startsWith(path));
}

function askDialog(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[role="alertdialog"]');
  if (!el) throw new Error('no dialog');
  return el;
}
/** The dialog's buttons are Cancel, then the action. */
async function answer(yes: boolean) {
  const buttons = (await waitFor(askDialog)).querySelectorAll<HTMLElement>('button');
  expect(buttons).toHaveLength(2);
  await press(buttons[yes ? 1 : 0]!);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
}

function field(id: string): HTMLInputElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${id}`);
  return el;
}

/** The text tied to a control by aria-describedby. */
function describedText(el: HTMLElement): string {
  return (el.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

/** A disabled button stays readable: never faded with opacity (V08). */
function expectReadableDisabled(button: HTMLElement) {
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(button.style.opacity).toBe('');
  // Its colors, and that they are readable: disabledButtonContrast.test.ts.
  expect(button.className.split(' ')).toContain(styles.button);
}

beforeEach(async () => {
  localStorage.clear();
  alertSpy = vi.fn();
  confirmSpy = vi.fn(() => true);
  vi.stubGlobal('alert', alertSpy);
  vi.stubGlobal('confirm', confirmSpy);
  // jsdom has no layout.
  Element.prototype.scrollIntoView = vi.fn();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ id: USER, phone: PHONE, full_name: 'Ana Pérez', level: 'bronce' }]));
  await backend.signIn({ id: USER, phone: PHONE });
  backend.onPath('/auth/v1/user', () =>
    json({ id: USER, aud: 'authenticated', role: 'authenticated', phone: PHONE.slice(1), user_metadata: { full_name: 'Ana Pérez' }, app_metadata: {} }));
});

afterEach(() => {
  expect(alertSpy).not.toHaveBeenCalled();
  expect(confirmSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('F69 /profile/edit', () => {
  async function open() {
    await renderScreen(EditProfilePage);
    await waitFor(() => expect(field('pe-phone').value).toBe('+53 5551 2345'));
    await typeInto(field('pe-name'), 'Ana Pérez');
  }

  it('says under the button that the name is missing, and keeps it readable', async () => {
    await open();
    await typeInto(field('pe-name'), '   ');
    const save = getButton(tr('web.save_changes'));
    expectReadableDisabled(save);
    expect(describedText(save)).toBe(tr('web.save_missing_name'));
  });

  it('puts a bad email under its field, without saving', async () => {
    await open();
    await typeInto(field('pe-email'), 'ana');
    await press(getButton(tr('web.save_changes')));
    const email = field('pe-email');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(email)).toContain(tr('web.email_invalid'));
    expect(document.activeElement).toBe(email);
    expect(sent('PATCH', '/rest/v1/users')).toHaveLength(0);
    // Typing again clears it.
    await typeInto(email, 'ana@correo.com');
    expect(email.getAttribute('aria-invalid')).toBeNull();
  });
});

describe('V39 the avatar', () => {
  it('is the same on /profile and /profile/edit, with the initial', async () => {
    const { unmount } = await renderScreen(ProfilePage);
    const onProfile = await waitFor(() => {
      const el = document.querySelector('[data-testid="profile-avatar"]');
      if (!el) throw new Error('no avatar');
      return el.innerHTML;
    });
    await unmount();
    await renderScreen(EditProfilePage);
    const onEdit = await waitFor(() => {
      const el = document.querySelector('[data-testid="profile-avatar"]');
      if (!el) throw new Error('no avatar');
      return el.innerHTML;
    });
    expect(onEdit).toBe(onProfile);
    expect(onEdit).toContain('>A<');
  });

  it('"Cambiar foto" is at least 44 px tall', async () => {
    await renderScreen(EditProfilePage);
    const change = await waitFor(() => getButton(tr('profile.change_photo')));
    // `small` is the 44 px button of the site (accountUi.test.tsx).
    expect(change.className.split(' ')).toContain(styles.small);
  });
});

describe('F65 /profile/saved-locations', () => {
  const HOME = { label: 'Casa', address: 'Calle 23 #100, Vedado', latitude: 23.14, longitude: -82.38, kind: 'home' };
  const GYM = { label: 'Gym', address: 'Calle L #200, Vedado', latitude: 23.141, longitude: -82.381, kind: 'other' };
  let failPatch: boolean;

  beforeEach(() => {
    failPatch = false;
    backend.onPath('/rest/v1/customer_profiles', (req) => {
      if (req.method === 'PATCH' && failPatch) return json({ message: 'boom', code: 'XX000' }, { status: 500 });
      const saved = req.method === 'PATCH' ? (req.body as { saved_locations: unknown[] }).saved_locations : [HOME, GYM];
      return restRowsResponse(req, [{ id: 'cp1', user_id: USER, saved_locations: saved }]);
    });
  });

  async function open() {
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Gym'));
  }

  it('names the edit and delete icons after the place', async () => {
    await open();
    expect(getButton(tr('web.edit_location_named', { name: 'Gym' }))).toBeTruthy();
    expect(getButton(tr('web.delete_location_named', { name: 'Gym' }))).toBeTruthy();
    expect(getButton(tr('web.delete_location_named', { name: tr('profile.location_kind_home') }))).toBeTruthy();
  });

  it('asks in its own dialog before deleting, and does nothing on Cancel', async () => {
    await open();
    await press(getButton(tr('web.delete_location_named', { name: 'Gym' })));
    expect(askDialog().textContent).toContain(tr('web.delete_location_confirm'));
    await answer(false);
    expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(0);

    await press(getButton(tr('web.delete_location_named', { name: 'Gym' })));
    await answer(true);
    await waitFor(() => expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(1));
    expect(sent('PATCH', '/rest/v1/customer_profiles')[0]!.body).toMatchObject({ saved_locations: [HOME] });
    await waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe(tr('web.location_deleted')));
  });

  it('shows a failed delete on the page', async () => {
    await open();
    failPatch = true;
    await press(getButton(tr('web.delete_location_named', { name: 'Gym' })));
    await answer(true);
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(tr('web.delete_location_error')));
    expect(screenText()).toContain('Gym');
  });

  it('after saving, brings the list back into view and says so', async () => {
    await open();
    await press(getButton(tr('web.edit_location_named', { name: 'Gym' })));
    await typeInto(field('saved-location-name'), 'Gimnasio');
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    scroll.mockClear();
    await press(getButton(tr('save')));
    await waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe(tr('web.location_saved')));
    expect(scroll).toHaveBeenCalled();
    const target = scroll.mock.contexts.at(-1) as HTMLElement;
    expect(target.textContent).toContain(tr('web.location_saved'));
  });

  it('says what is missing under a disabled Save', async () => {
    await open();
    await press(getButton(tr('web.add_location')));
    const save = getButton(tr('save'));
    expectReadableDisabled(save);
    expect(describedText(save)).toBe(tr('web.location_missing_name'));
    await typeInto(field('saved-location-name'), 'Abuela');
    expect(describedText(getButton(tr('save')))).toBe(tr('web.location_missing_address'));
  });
});

describe('F65 /profile/saved-locations: writes in a row (TG-135 B1 v1)', () => {
  const GYM = { label: 'Gym', address: 'Calle L #200, Vedado', latitude: 23.141, longitude: -82.381, kind: 'other' };
  const OFFICE = { label: 'Office', address: 'Calle 23 #500, Vedado', latitude: 23.142, longitude: -82.382, kind: 'other' };
  let stored: unknown[];
  let releaseFirst: () => void;

  beforeEach(() => {
    stored = [GYM, OFFICE];
    let held = false;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    backend.onPath('/rest/v1/customer_profiles', async (req) => {
      if (req.method === 'PATCH') {
        // The first PATCH answers only when the test lets it.
        if (!held) { held = true; await gate; }
        stored = (req.body as { saved_locations: unknown[] }).saved_locations;
      }
      return restRowsResponse(req, [{ id: 'cp1', user_id: USER, saved_locations: stored }]);
    });
  });

  const names = () => (stored as { label: string }[]).map((l) => l.label);

  it('two deletions while the first is still saving leave the list empty', async () => {
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Office'));
    await press(getButton(tr('web.delete_location_named', { name: 'Gym' })));
    await answer(true);
    await waitFor(() => expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(1));
    // The second delete is asked while the first PATCH is still in flight.
    await press(getButton(tr('web.delete_location_named', { name: 'Office' })));
    await waitFor(askDialog);
    releaseFirst();
    await waitFor(() => expect(screenText()).not.toContain('Gym'));
    await answer(true);
    await waitFor(() => expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(2));
    await waitFor(() => expect(screenText()).not.toContain('Office'));
    expect(sent('PATCH', '/rest/v1/customer_profiles').map((r) => (r.body as { saved_locations: { label: string }[] }).saved_locations.map((l) => l.label)))
      .toEqual([['Office'], []]);
    expect(names()).toEqual([]);
  });

  it('a save of Office while Gym is being deleted keeps Gym deleted', async () => {
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Office'));
    await press(getButton(tr('web.edit_location_named', { name: 'Office' })));
    await press(getButton(tr('web.delete_location_named', { name: 'Gym' })));
    await answer(true);
    await waitFor(() => expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(1));
    await typeInto(field('saved-location-name'), 'Oficina');
    await press(getButton(tr('save')));
    releaseFirst();
    await waitFor(() => expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(2));
    await waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe(tr('web.location_saved')));
    expect(names()).toEqual(['Oficina']);
    expect(screenText()).not.toContain('Gym');
  });

  it('a save of Gym while Gym is being deleted does not bring it back', async () => {
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Office'));
    await press(getButton(tr('web.edit_location_named', { name: 'Gym' })));
    await press(getButton(tr('web.delete_location_named', { name: 'Gym' })));
    await answer(true);
    await waitFor(() => expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(1));
    await typeInto(field('saved-location-name'), 'Gimnasio');
    await press(getButton(tr('save')));
    releaseFirst();
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(tr('web.location_edit_gone')));
    expect(sent('PATCH', '/rest/v1/customer_profiles')).toHaveLength(1);
    expect(names()).toEqual(['Office']);
    expect(screenText()).not.toContain('Gimnasio');
  });
});

describe('/profile/devices', () => {
  it('asks in its own dialog, and a failed removal shows on the page', async () => {
    backend.onPath('/rest/v1/user_known_devices', (req) =>
      req.method === 'DELETE' ? json({ message: 'boom' }, { status: 500 }) : restRowsResponse(req, [{ id: 'd1', device_id: 'other', platform: 'android', model: 'Pixel 6', os_version: '14', last_seen_at: '2026-12-01T10:00:00Z', created_at: '2026-11-01T10:00:00Z' }]));
    await renderScreen(DevicesPage);
    const revoke = await waitFor(() => getButton(new RegExp(`^${tr('devices.revoke')}: Pixel 6`)));
    await press(revoke);
    expect(askDialog().textContent).toContain(tr('devices.revoke_confirm_title'));
    await answer(true);
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(tr('devices.revoke_error')));
  });
});

describe('/profile/recurring-rides', () => {
  const RIDE = {
    id: 'rr1', customer_id: USER, status: 'active',
    pickup_address: 'Calle 23 #100, Vedado', pickup_latitude: 23.14, pickup_longitude: -82.38,
    dropoff_address: 'Calle L #200, Vedado', dropoff_latitude: 23.141, dropoff_longitude: -82.381,
    days_of_week: [1, 3], time_of_day: '08:00:00', service_type: 'moto_standard', payment_method: 'cash',
    next_occurrence_at: null, created_at: '2026-11-01T10:00:00Z',
  };

  beforeEach(() => {
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    backend.onPath('/rest/v1/recurring_rides', (req) => restRowsResponse(req, [RIDE]));
  });

  it('deletes only after its own dialog', async () => {
    await renderScreen(RecurringRidesPage);
    const del = await waitFor(() => getButton(tr('web.recurring_delete')));
    await press(del);
    expect(askDialog().textContent).toContain(tr('web.recurring_delete_confirm'));
    await answer(false);
    expect(sent('PATCH', '/rest/v1/recurring_rides')).toHaveLength(0);
    await press(getButton(tr('web.recurring_delete')));
    await answer(true);
    await waitFor(() => expect(sent('PATCH', '/rest/v1/recurring_rides')[0]?.body).toMatchObject({ status: 'deleted' }));
  });

  it('a new one says what is missing under the disabled Save', async () => {
    await renderScreen(RecurringRidesPage);
    await press(await waitFor(() => getButton(tr('web.recurring_create_plus'))));
    const save = getButton(tr('web.recurring_save'));
    expectReadableDisabled(save);
    expect(describedText(save)).toBe(tr('web.recurring_missing_pickup'));
  });
});

describe('/profile/trusted-contacts', () => {
  const CONTACT = { id: 'tc1', user_id: USER, name: 'Luis', phone: '+5355511111', email: null, relationship: null, auto_share: true, is_emergency: false, created_at: '2026-11-01T10:00:00Z' };

  beforeEach(() => {
    backend.onPath('/rest/v1/trusted_contacts', (req) => (req.method === 'DELETE' ? new Response(null, { status: 204 }) : restRowsResponse(req, [CONTACT])));
  });

  it('puts a bad phone under its field, not at the top of the page', async () => {
    await renderScreen(TrustedContactsPage);
    await press(await waitFor(() => getButton(tr('web.add_contact'))));
    const add = getButton(tr('web.add'));
    expectReadableDisabled(add);
    expect(describedText(add)).toBe(tr('web.contact_missing_name'));
    await typeInto(field('tc-name'), 'Rosa');
    await typeInto(field('tc-phone'), '123');
    await press(getButton(tr('web.add')));
    const phone = field('tc-phone');
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(phone)).toContain(tr('errors.contact_phone_invalid'));
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
    expect(sent('POST', '/rest/v1/trusted_contacts')).toHaveLength(0);
  });

  it('deletes only after its own dialog', async () => {
    await renderScreen(TrustedContactsPage);
    await press(await waitFor(() => getButton(tr('web.delete_contact_label', { name: 'Luis' }))));
    expect(askDialog().textContent).toContain(tr('web.delete_contact_confirm', { name: 'Luis' }));
    await answer(true);
    await waitFor(() => expect(sent('DELETE', '/rest/v1/trusted_contacts')).toHaveLength(1));
  });
});

describe('company forms (V08, V13)', () => {
  const COMPANY = {
    id: '00000000-0000-4000-8000-00000000c0a1', name: 'Empresa de prueba', status: 'approved', created_by: USER,
    monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0,
    allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
  };

  function expectTimeFieldsFit() {
    const times = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="time"]'));
    expect(times.length).toBe(2);
    for (const time of times) {
      // The one field of the account pages: its whole column, padding included, in the page's font.
      expect(time.className).toBe(`input-base ${styles.input}`);
      expect(document.querySelector(`label[for="${time.id}"]`)?.textContent).toBeTruthy();
    }
  }

  /** 22 px instead of the browser's 13 px. */
  function expectBigCheckbox() {
    const invoice = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect([invoice.style.width, invoice.style.height]).toEqual(['22px', '22px']);
  }

  it('/empresas/registro: the disabled "Enviar solicitud" is readable and says what is missing', async () => {
    await renderScreen(CompanySignupPage);
    const submit = await waitFor(() => getButton('Enviar solicitud'));
    expectReadableDisabled(submit);
    expect(describedText(submit)).toBe('Escribe el nombre de la empresa para enviar.');
    expectTimeFieldsFit();
    expectBigCheckbox();
  });

  it('the request form of /profile/corporate does the same', async () => {
    await renderScreen(() => <CorporateRequestForm userId={USER} session="own" onSubmitted={() => {}} />);
    const submit = getButton('Enviar solicitud');
    expectReadableDisabled(submit);
    expect(describedText(submit)).toBe('Escribe el nombre de la empresa para enviar.');
    expectTimeFieldsFit();
    expectBigCheckbox();
  });

  it('/profile/corporate: the hours fit, and removing someone asks in its own dialog', async () => {
    backend.onPath('/rest/v1/corporate_employees', (req) =>
      req.method === 'PATCH'
        ? json([{ id: 'e2' }])
        : restRowsResponse(req, [{ role: 'admin', corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]));
    backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [COMPANY]));
    backend.onPath('/rest/v1/rpc/get_corporate_employees', () =>
      json([{ id: 'e2', corporate_account_id: COMPANY.id, user_id: '22222222-2222-4222-8222-222222222222', role: 'employee', is_active: true, full_name: 'Rosa Díaz', phone: '+5355522222', created_at: '2026-11-01T10:00:00Z' }]));
    backend.onPath('/rest/v1/rpc/corporate_open_rides', () => json({ to_cancel: 0, to_pay: 0 }));
    backend.onPath('/rest/v1/rpc/remove_corporate_employee', () => json({ removed: true, to_cancel: 0, to_pay: 0 }));
    await renderScreen(CorporatePage);
    await press(await waitFor(() => getButton(/Editar pol/)));
    expectTimeFieldsFit();

    const remove = await waitFor(() => getButton(tr('account.company_remove', { ns: 'web', name: 'Rosa Díaz' })));
    await press(remove);
    await waitFor(() => expect(askDialog().textContent).toContain(tr('corporate_remove_employee_confirm', { ns: 'web' })));
    await answer(false);
    expect(sent('POST', '/rest/v1/rpc/remove_corporate_employee')).toHaveLength(0);
    await press(remove);
    await waitFor(() => askDialog().textContent);
    await answer(true);
    await waitFor(() => expect(sent('POST', '/rest/v1/rpc/remove_corporate_employee')).toHaveLength(1));
  });
});
