// ============================================================
// The places of a pilot business where a driver picks up, who may ask for its
// shipments, and what an employee sees of it (TG-444, 00843), on
// /profile/corporate.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, flush, getByText, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { clearPoiCaches } from '@tricigo/utils';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
/** While it holds, the street of a point of the map answers when the test says so. */
const street = vi.hoisted(() => ({ hold: false, answer: (_line: string) => {} }));
vi.mock('@tricigo/utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...real,
    reverseGeocode: (lat: number, lng: number) => (street.hold
      ? new Promise<string>((resolve) => { street.answer = resolve; })
      : real.reverseGeocode(lat, lng)),
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.params,
  usePathname: () => '/profile/corporate',
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('next/dynamic', async () => {
  const { default: PlaceMap } = await import('@/app/profile/saved-locations/SavedLocationsMap');
  return { default: () => PlaceMap };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);

import CorporatePage from '@/app/profile/corporate/page';
import styles from '@/components/ui/ui.module.css';
import { finishStyle, markersOf, onMap, placeOf, resetMapbox } from './support/fakeMapbox';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1), phone: '+5355550101' };
const CORA = uuid(3);
const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });
const place = (key: string, options?: Record<string, unknown>) => web(`business_places.${key}`, options);
const people = (key: string, options?: Record<string, unknown>) => web(`business_people.${key}`, options);

const A = {
  id: uuid(901), name: 'Pizzería El Trigal', status: 'approved', created_by: ANA.id, is_fleet_owner: false,
  contact_phone: '+5355550122', contact_email: null, tax_id: null, suspended_reason: null, created_at: '2026-11-20T12:00:00Z',
  monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
};
const CAPITOLIO = { place_name: 'Capitolio Nacional', address: 'La Habana Vieja, La Habana', latitude: 23.1352, longitude: -82.3597 };
const CAPITOLIO_FULL = 'Capitolio Nacional, Prado e/ Dragones y San José, La Habana Vieja, La Habana';

interface Pickup { id: string; corporate_account_id: string; name: string; address: string; lat: number; lng: number; instructions: string | null; is_active: boolean }
const pickup = (n: number, name: string, over: Partial<Pickup> = {}): Pickup => ({
  id: uuid(4_000 + n), corporate_account_id: A.id, name, address: 'Calle 23 e/ L y M, Plaza de la Revolución, La Habana', lat: 23.14, lng: -82.383, instructions: null, is_active: true, ...over,
});

let backend: FakeSupabase;
let pilot: boolean;
/** The companies whose account they read, and the businesses they work in. */
let companies: (typeof A)[];
let businesses: { id: string; name: string; status: string; role: string; can_book: boolean }[];
/** null: the server does not have 00843 yet. */
let pickups: Pickup[] | null;
let bookers: string[] | null;
const STAFF = [{ id: ANA.id, name: 'Ana Pérez', role: 'admin' }, { id: CORA, name: 'Cora Díaz', role: 'employee' }];

const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;
const eq = (req: FakeRequest, column: string) => query(req).get(column)?.replace('eq.', '');
const writes = (table: string) => backend.requests.filter((req) => req.method !== 'GET' && req.path.startsWith(`/rest/v1/${table}`));

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  clearPoiCaches();
  resetMapbox();
  localStorage.clear();
  street.hold = false;
  pilot = true;
  companies = [A];
  businesses = [{ id: A.id, name: A.name, status: 'approved', role: 'admin', can_book: false }];
  pickups = [];
  bookers = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 1_000, held: 0 }]));
  backend.onPath('/rest/v1/rpc/is_pilot_business', () => json(pilot));
  backend.onPath('/rest/v1/rpc/get_my_businesses', () => json(businesses));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json(STAFF.map((person, i) => ({
    id: uuid(3_000 + i), user_id: person.id, role: person.role, is_active: true, created_at: '2026-11-20T12:00:00Z', full_name: person.name, phone: `+53555501${i}0`,
  })), { headers: { 'Content-Range': `0-${STAFF.length - 1}/${STAFF.length}` } }));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => json((req.body as { p_lat: number }).p_lat.toFixed(3) === '23.135'
    ? [{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'La Habana Vieja' }]
    : (req.body as { p_lat: number }).p_lat > 23.2 ? [] : [{ main_street: 'Reina', cross_streets: ['Águila', 'Ángeles'], municipality: 'Centro Habana' }]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...CAPITOLIO, matchedCategory: 'tourism', source: 'google' }] }));
  backend.onPath('/rest/v1/corporate_employees', (req) => {
    if (req.method === 'PATCH') {
      const { can_book } = req.body as { can_book: boolean };
      const who = eq(req, 'user_id')!;
      bookers = [...bookers!.filter((id) => id !== who), ...(can_book ? [who] : [])];
      return json([{ can_book }]);
    }
    if (query(req).has('can_book')) {
      return bookers ? json(bookers.map((user_id) => ({ user_id }))) : json({ code: '42703', message: 'column corporate_employees.can_book does not exist' }, { status: 400 });
    }
    // An employee of the pilot does not get their own row: the server closes it to them.
    return restRowsResponse(req, query(req).has('corporate_account_id')
      ? [{ role: 'admin' }]
      : companies.map((one) => ({ corporate_account_id: one.id, corporate_accounts: one })));
  });
  backend.onPath('/rest/v1/business_pickups', (req) => {
    if (!pickups) return json({ code: 'PGRST205', message: "Could not find the table 'public.business_pickups' in the schema cache" }, { status: 404 });
    if (req.method === 'POST') {
      const row = { ...pickup(pickups.length + 1, ''), ...(req.body as Partial<Pickup>) };
      pickups.push(row);
      return json([row], { status: 201 });
    }
    if (req.method === 'PATCH') {
      const row = Object.assign(pickups.find((one) => one.id === eq(req, 'id'))!, req.body);
      return json([row]);
    }
    return json(pickups.filter((one) => one.is_active));
  });
  await backend.signIn(ANA);
});

async function open(until: string) {
  await renderScreen(CorporatePage);
  await waitFor(() => expect(screenText()).toContain(until), 8_000);
  await flush();
}
const groupOf = (title: string) => [...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === title);
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
const field = (id: string) => document.getElementById(`place-${A.id}-${id}`) as HTMLInputElement;
const addressField = () => document.querySelector<HTMLInputElement>(`[placeholder="${place('address_placeholder')}"]`)!;
const save = () => field('save') as unknown as HTMLButtonElement;
const write = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  if (el instanceof HTMLInputElement) return typeInto(el, text);
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
async function pickCapitolio() {
  await typeInto(addressField(), 'Capitolio');
  await press(await waitFor(() => getByText('Capitolio Nacional'), 8_000));
}
async function newPlace() {
  await open(place('intro'));
  await press(button(place('add'))!);
}
const box = (name: string) => document.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${people('can_book_label', { name })}"]`)!;

describe('the places of a pilot business', { timeout: 30_000 }, () => {
  it('adds one with its point, the whole address and what the driver has to know, and lands on it', async () => {
    await newPlace();
    expect(save().disabled).toBe(true);
    expect(screenText()).toContain(place('missing_name'));
    await write(field('name'), '  Sucursal   de  23 ');
    expect(screenText()).toContain(place('missing_address'));
    await pickCapitolio();
    await write(field('instructions'), 'Entrada por el parqueo');
    await press(save());
    await waitFor(() => expect(writes('business_pickups')).toHaveLength(1), 8_000);
    expect(writes('business_pickups')[0]).toMatchObject({
      method: 'POST',
      body: { corporate_account_id: A.id, name: 'Sucursal de 23', address: CAPITOLIO_FULL, lat: CAPITOLIO.latitude, lng: CAPITOLIO.longitude, instructions: 'Entrada por el parqueo' },
    });
    await waitFor(() => expect(screenText()).toContain(place('saved', { name: 'Sucursal de 23' })));
    const row = [...groupOf(place('title'))!.querySelectorAll('li')][0]!;
    expect(row.textContent).toContain(CAPITOLIO_FULL);
    expect(row.textContent).toContain('Entrada por el parqueo');
    expect(document.activeElement).toBe(row);
    expect(screenText()).not.toContain(place('intro'));
  });

  it('a text that was not picked has no point: it cannot be saved', async () => {
    await newPlace();
    await write(field('name'), 'Almacén');
    await pickCapitolio();
    expect(save().disabled).toBe(false);
    await typeInto(addressField(), 'Capitolio, puerta de atrás');
    expect(save().disabled).toBe(true);
    expect(screenText()).toContain(place('missing_address'));
  });

  it('a tap close to the address moves the door and keeps the address; far from it, it is another address', async () => {
    await newPlace();
    await write(field('name'), 'Almacén');
    await pickCapitolio();
    await waitFor(() => expect(screenText()).toContain(CAPITOLIO_FULL), 8_000);
    await press(button(place('pick'))!);
    await finishStyle();
    await onMap('click', { lngLat: { lat: 23.1355, lng: -82.3601 } });
    expect(screenText()).toContain(CAPITOLIO_FULL);
    await onMap('click', { lngLat: { lat: 23.1302, lng: -82.3702 } });
    await waitFor(() => expect(screenText()).toContain('Reina e/ Águila y Ángeles'), 8_000);
    expect(screenText()).not.toContain('Capitolio Nacional');
    await onMap('click', { lngLat: { lat: 23.1305, lng: -82.3702 } });
    await press(save());
    await waitFor(() => expect(writes('business_pickups')).toHaveLength(1), 8_000);
    const body = writes('business_pickups')[0]!.body as Pickup;
    expect(body).toMatchObject({ lat: 23.1305, lng: -82.3702, instructions: null });
    expect(body.address).toContain('Reina e/ Águila y Ángeles');
  });

  it('the pin is where the map was tapped, and goes when the address is written again', async () => {
    await newPlace();
    await press(button(place('pick'))!);
    await finishStyle();
    const pins = () => markersOf('map-dropoff').map(placeOf);
    await onMap('click', { lngLat: { lat: 23.1302, lng: -82.3702 } });
    expect(pins()).toEqual([[-82.3702, 23.1302]]);
    await onMap('click', { lngLat: { lat: 23.15, lng: -82.42 } });
    expect(pins()).toEqual([[-82.42, 23.15]]);
    await typeInto(addressField(), 'Calle 2');
    expect(pins()).toEqual([]);
  });

  it('the street of an older point never names a newer one', async () => {
    street.hold = true;
    await newPlace();
    await write(field('name'), 'Almacén');
    await press(button(place('pick'))!);
    await finishStyle();
    await onMap('click', { lngLat: { lat: 23.15, lng: -82.42 } });
    await pickCapitolio();
    await waitFor(() => expect(screenText()).toContain(CAPITOLIO_FULL), 8_000);
    await act(async () => { street.answer('Calle Vieja e/ Uno y Dos, Playa'); });
    await flush();
    expect(screenText()).toContain(CAPITOLIO_FULL);
    expect(screenText()).not.toContain('Calle Vieja');
  });

  it.each([
    ['waits for the street of its point', true, 'Calle 60 e/ 5ta y 7ma, Playa'],
    ['but not for ever: the point is enough', false, '23.10000, -82.43000'],
  ])('saved at once, it %s', async (_case, comes, address) => {
    street.hold = true;
    await newPlace();
    await write(field('name'), 'Almacén');
    await press(button(place('pick'))!);
    await finishStyle();
    await onMap('click', { lngLat: { lat: 23.1, lng: -82.43 } });
    await press(save());
    expect(writes('business_pickups')).toEqual([]);
    if (comes) await act(async () => { street.answer(address); });
    await waitFor(() => expect(writes('business_pickups')).toHaveLength(1), 8_000);
    expect(writes('business_pickups')[0]!.body).toMatchObject({ address, lat: 23.1, lng: -82.43 });
    // A coordinate is for the server: nobody reads one.
    await waitFor(() => expect(screenText()).toContain(comes ? address : tr('location.no_address', { ns: 'common' })));
  });

  it('a point outside Cuba says so before anything is sent', async () => {
    await newPlace();
    await write(field('name'), 'Miami');
    await press(button(place('pick'))!);
    await finishStyle();
    await onMap('click', { lngLat: { lat: 25.76, lng: -80.19 } });
    expect(save().disabled).toBe(true);
    expect(screenText()).toContain(place('error.outside'));
  });

  it('says beside the name that there is one with it, and keeps what was written', async () => {
    backend.onPath('/rest/v1/business_pickups', (req) => (req.method === 'GET' ? json([])
      : json({ code: '23505', message: 'duplicate key value violates unique constraint "business_pickups_name_key"' }, { status: 409 })));
    await newPlace();
    await write(field('name'), 'Sucursal de 23');
    await pickCapitolio();
    await press(save());
    await waitFor(() => expect(document.getElementById(field('name').getAttribute('aria-describedby') ?? '')?.textContent).toContain(place('error.name')), 8_000);
    expect(field('name').value).toBe('Sucursal de 23');
    expect(save().disabled).toBe(false);
  });

  it.each([
    ['a limit', { code: 'P0001', message: 'Frase', details: 'corporate_pickup_limit' }, 400, 'error.limit'],
    ['somebody who no longer manages it', { code: '42501', message: 'new row violates row-level security policy' }, 403, 'error.not_admin'],
    ['anything else', { code: '57014', message: 'canceling statement due to statement timeout' }, 500, 'error.generic'],
  ])('says what happened with %s', async (_case, body, status, textKey) => {
    backend.onPath('/rest/v1/business_pickups', (req) => (req.method === 'GET' ? json([]) : json(body, { status })));
    await newPlace();
    await write(field('name'), 'Sucursal');
    await pickCapitolio();
    await press(save());
    await waitFor(() => expect(screenText()).toContain(place(textKey)), 8_000);
    expect(screenText()).not.toContain(body.message);
  });

  it('changes one, and takes one out after asking', async () => {
    pickups = [pickup(1, 'Almacén', { instructions: 'Tocar el timbre' }), pickup(2, 'Sucursal de 23'), pickup(3, 'Zaguán')];
    await open('Sucursal de 23');
    await press(button(place('edit', { name: 'Almacén' }))!);
    expect(field('name').value).toBe('Almacén');
    expect((field('instructions') as unknown as HTMLTextAreaElement).value).toBe('Tocar el timbre');
    await write(field('name'), 'Taller');
    await write(field('instructions'), ' ');
    await press(save());
    await waitFor(() => expect(writes('business_pickups')).toHaveLength(1), 8_000);
    expect(writes('business_pickups')[0]!.path).toContain(`id=eq.${uuid(4_001)}`);
    expect(writes('business_pickups')[0]!.body).toEqual({ name: 'Taller', address: pickup(1, '').address, lat: 23.14, lng: -82.383, instructions: null });
    await waitFor(() => expect([...groupOf(place('title'))!.querySelectorAll('li')].map((li) => li.textContent)).toEqual([expect.stringContaining('Sucursal de 23'), expect.stringContaining('Taller'), expect.stringContaining('Zaguán')]));

    await press(button(place('remove', { name: 'Taller' }))!);
    expect(screenText()).toContain(place('remove_text', { name: 'Taller' }));
    await press(button(place('remove_confirm'))!);
    await waitFor(() => expect(screenText()).toContain(place('removed', { name: 'Taller' })));
    expect(writes('business_pickups')[1]!.body).toEqual({ is_active: false });
    expect(groupOf(place('title'))!.querySelectorAll('li')).toHaveLength(2);
  });

  it('nothing changed on the server is not a place taken out', async () => {
    pickups = [pickup(1, 'Almacén')];
    const read = json;
    backend.onPath('/rest/v1/business_pickups', (req) => read(req.method === 'GET' ? pickups : []));
    await open('Almacén');
    await press(button(place('remove', { name: 'Almacén' }))!);
    await press(button(place('remove_confirm'))!);
    await waitFor(() => expect(screenText()).toContain(place('error.not_admin')));
    expect(groupOf(place('title'))!.querySelectorAll('li')).toHaveLength(1);
  });

  it('a list that cannot be read says so and is asked again', async () => {
    let fail = true;
    backend.onPath('/rest/v1/business_pickups', () => (fail ? json({ code: '57014', message: 'timeout' }, { status: 500 }) : json([pickup(1, 'Almacén')])));
    await open(place('load_error'));
    expect(button(place('add'))).toBeUndefined();
    fail = false;
    await press([...groupOf(place('title'))!.querySelectorAll('button')][0]!);
    await waitFor(() => expect(screenText()).toContain('Almacén'));
  });

  it.each([
    ['an ordinary company', () => { pilot = false; }],
    ['a server without them', () => { pickups = null; bookers = null; }],
  ])('%s has no places and no permission', async (_case, prepare) => {
    prepare();
    await open('Cora Díaz');
    expect(groupOf(place('title'))).toBeUndefined();
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    expect(screenText()).not.toContain(people('can_book_none'));
    expect(screenText()).not.toContain(people('can_book_load_error'));
  });
});

describe('who may ask for shipments', { timeout: 30_000 }, () => {
  it('nobody at first; the admin gives it, also to themself, and takes it away', async () => {
    await open(people('can_book_none'));
    expect(box('Ana Pérez').checked).toBe(false);
    await press(box('Ana Pérez'));
    await press(box('Cora Díaz'));
    await waitFor(() => expect(bookers).toEqual([ANA.id, CORA]));
    expect(box('Ana Pérez').checked).toBe(true);
    expect(screenText()).not.toContain(people('can_book_none'));
    await press(box('Cora Díaz'));
    await waitFor(() => expect(bookers).toEqual([ANA.id]));
    expect(box('Cora Díaz').checked).toBe(false);
    // Only that person, in this company, and only if they still work there.
    expect(writes('corporate_employees').at(-1)!.path).toMatch(new RegExp(`corporate_account_id=eq\\.${A.id}.*user_id=eq\\.${CORA}.*is_active=eq\\.true`));
  });

  it('changed twice before the first answer: one write at a time, and the last one stands', async () => {
    const waiting: (() => void)[] = [];
    let now = 0;
    let most = 0;
    backend.onPath('/rest/v1/corporate_employees', (req) => {
      if (req.method !== 'PATCH') return query(req).has('can_book') ? json([]) : restRowsResponse(req, query(req).has('corporate_account_id') ? [{ role: 'admin' }] : [{ corporate_account_id: A.id, corporate_accounts: A }]);
      most = Math.max(most, ++now);
      return new Promise<Response>((resolve) => { waiting.push(() => { now -= 1; resolve(json([req.body])); }); });
    });
    await open(people('can_book_none'));
    await press(box('Cora Díaz'));
    await press(box('Cora Díaz'));
    expect(box('Cora Díaz').checked).toBe(false);
    await press(box('Cora Díaz'));
    await press(box('Cora Díaz'));
    expect(waiting).toHaveLength(1);
    await act(async () => { waiting[0]!(); });
    await waitFor(() => expect(waiting).toHaveLength(2));
    await act(async () => { waiting[1]!(); });
    await flush();
    expect(most).toBe(1);
    expect(writes('corporate_employees').map((req) => (req.body as { can_book: boolean }).can_book)).toEqual([true, false]);
    expect(box('Cora Díaz').checked).toBe(false);
  });

  it.each([
    ['a failure', () => json({ code: '57014', message: 'timeout' }, { status: 500 })],
    ['a person who left', () => json([])],
  ])('goes back after %s, and says whose it was', async (_case, answer) => {
    const real = STAFF;
    await open(people('can_book_none'));
    backend.onPath('/rest/v1/corporate_employees', (req) => (req.method === 'PATCH' ? answer() : json([])));
    await press(box(real[1]!.name));
    await waitFor(() => expect(screenText()).toContain(people('can_book_error', { name: 'Cora Díaz' })));
    expect(box('Cora Díaz').checked).toBe(false);
  });

  it('a yes whose answer was lost shows as the server has it', async () => {
    await open(people('can_book_none'));
    backend.onPath('/rest/v1/corporate_employees', (req) => (req.method === 'PATCH'
      ? json({ code: '', message: 'TypeError: Failed to fetch' }, { status: 500 })
      : json([{ user_id: CORA }])));
    await press(box('Cora Díaz'));
    await waitFor(() => expect(screenText()).toContain(people('can_book_error', { name: 'Cora Díaz' })));
    await waitFor(() => expect(box('Cora Díaz').checked).toBe(true));
  });

  it('a yes whose answer was lost, and the read after it too, shows when the connection is back', async () => {
    await open(people('can_book_none'));
    const real = (req: FakeRequest) => (query(req).has('can_book') ? json([{ user_id: CORA }]) : restRowsResponse(req, [{ role: 'admin' }]));
    let down = true;
    backend.onPath('/rest/v1/corporate_employees', (req) => (down ? json({ code: '', message: 'TypeError: Failed to fetch' }, { status: 500 }) : real(req)));
    await press(box('Cora Díaz'));
    await waitFor(() => expect(screenText()).toContain(people('can_book_error', { name: 'Cora Díaz' })));
    expect(box('Cora Díaz').checked).toBe(false);
    down = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(box('Cora Díaz').checked).toBe(true));
  });

  it('goes from the page with who is removed', async () => {
    bookers = [CORA];
    await open('Cora Díaz');
    await waitFor(() => expect(box('Cora Díaz').checked).toBe(true));
    expect(screenText()).not.toContain(people('can_book_none'));
    const before = backend.requests.length;
    backend.onPath('/rest/v1/rpc/corporate_open_rides', () => json({ to_cancel: 0, to_pay: 0 }));
    backend.onPath('/rest/v1/rpc/remove_corporate_employee', () => { bookers = []; return json({ removed: true, to_cancel: 0, to_pay: 0 }); });
    await press(button(web('account.company_remove', { name: 'Cora Díaz' }))!);
    await press(await waitFor(() => { const yes = button(web('account.company_remove_confirm')); expect(yes).toBeTruthy(); return yes!; }));
    await waitFor(() => expect(screenText()).toContain(people('can_book_none')));
    expect(backend.requests.length).toBeGreaterThan(before);
  });

  it('a permission that cannot be read is not a no', async () => {
    const before = backend;
    before.onPath('/rest/v1/corporate_employees', (req) => (query(req).has('can_book')
      ? json({ code: '57014', message: 'timeout' }, { status: 500 })
      : restRowsResponse(req, query(req).has('corporate_account_id') ? [{ role: 'admin' }] : [{ corporate_account_id: A.id, corporate_accounts: A }])));
    await open(people('can_book_load_error'));
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    expect(screenText()).not.toContain(people('can_book_none'));
  });
});

describe('an employee of a pilot business', { timeout: 30_000 }, () => {
  const work = (over = {}) => ({ id: A.id, name: A.name, status: 'approved', role: 'employee', can_book: false, ...over });

  it.each([
    ['me_no', {}],
    ['me_yes', { can_book: true }],
    ['me_stopped', { can_book: true, status: 'suspended' }],
  ])('sees where they work and %s, with nothing of its money', async (textKey, over) => {
    companies = [];
    businesses = [work(over)];
    await open(A.name);
    expect(screenText()).toContain(people(textKey));
    expect(screenText()).toContain(people('me_role'));
    expect(document.querySelectorAll(`.${styles.company}`)).toHaveLength(1);
    // Not the form to ask for a company of their own, nor a read of this one's balance or staff.
    expect(screenText()).not.toContain(web('corporate_form.intro'));
    expect(backend.requests.filter((req) => /get_corporate_balance|get_corporate_employees|business_pickups/.test(req.path))).toEqual([]);
  });

  it('beside the company they manage, each one once', async () => {
    businesses = [...businesses, work({ id: uuid(902), name: 'Farmacia La Luz', can_book: true })];
    await open('Farmacia La Luz');
    expect([...document.querySelectorAll(`.${styles.company} h2[id^="company-"]`)].map((h) => h.textContent)).toEqual([A.name, 'Farmacia La Luz']);
  });

  it('where they work cannot be read: the company they manage stays, and with none the page says so', async () => {
    backend.onPath('/rest/v1/rpc/get_my_businesses', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    await open(A.name);
    await cleanupScreens();
    companies = [];
    await open(web('account.company_load_error'));
    expect(screenText()).not.toContain(web('corporate_form.intro'));
  });

  it('who requested a business that is on hold still reads why', async () => {
    companies = [];
    businesses = [work({ role: 'admin', status: 'suspended' })];
    backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [{ ...A, status: 'suspended' }]));
    await open(web('account.company_suspended'));
    expect(screenText()).not.toContain(people('me_stopped'));
  });

  it('who requested one on hold and manages another reads it beside the other', async () => {
    businesses = [...businesses, work({ id: uuid(902), name: 'Farmacia La Luz', role: 'admin', status: 'suspended' })];
    backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [{ ...A, id: uuid(902), name: 'Farmacia La Luz', status: 'suspended' }]));
    await open('Farmacia La Luz');
    expect(screenText()).toContain(people('me_stopped'));
    expect(screenText()).toContain(people('can_book_none'));
  });

  it('another admin of it reads that it is on hold', async () => {
    companies = [];
    businesses = [work({ role: 'admin', status: 'suspended' })];
    await open(people('me_stopped'));
    expect(screenText()).toContain(people('me_admin'));
  });
});

describe('the way to ask for a shipment (TG-446)', { timeout: 30_000 }, () => {
  const link = () => document.querySelector('a[href="/negocios"]');

  it('is there for somebody of the pilot, with what they may do, and for nobody else', async () => {
    businesses[0]!.can_book = true;
    await open(A.name);
    await waitFor(() => expect(link()?.textContent).toBe(tr('business_shipment.open', { ns: 'web' })), 8_000);
    await cleanupScreens();
    businesses[0]!.can_book = false;
    await open(A.name);
    await waitFor(() => expect(link()?.textContent).toBe(tr('business_shipments.open', { ns: 'web' })), 8_000);
    await cleanupScreens();
    // A company that is not in the pilot.
    businesses = [];
    pilot = false;
    await open(A.name);
    expect(link()).toBeNull();
  });
});
