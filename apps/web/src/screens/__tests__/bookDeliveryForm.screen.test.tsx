// ============================================================
// /book with a delivery: the form rules (TG-9 point 6), shared with the rider
// app (deliveryFormProblems in @tricigo/utils).
// - The description is required (Eduardo's decision of 27/11): the web used to
//   send "Delivery" when it was empty.
// - The recipient's phone has to be a number that can be right, and it is
//   stored with +53. send-sms hands it to D7 as stored: in prod the code texts
//   to 8 digits saved without +53 came back un_delivered.
// - A weight or a measure, when given, has to be a positive number.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams('service=mensajeria'),
  usePathname: () => '/book',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', phone: '+5355550199' };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

// TG-126: a request waits up to 3 s (COMPLETION_WAIT_MS) for the street lines of its ends.
const WAIT_MS = 5000;
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';

const MOTO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b',
  slug: 'moto_standard',
  name_es: 'Moto',
  is_active: true,
  base_fare_cup: 200,
  per_km_rate_cup: 90,
  per_minute_rate_cup: 8,
  min_fare_cup: 580,
  max_passengers: 1,
};

function capsRow(vehicle_type: string) {
  return {
    vehicle_type,
    max_weight_kg: 300,
    max_length_cm: 200,
    max_width_cm: 150,
    max_height_cm: 150,
    accepted_categories: ['comida', 'documentos', 'fragil', 'paquete_grande', 'paquete_pequeno'],
    available_count: 5,
  };
}

let backend: FakeSupabase;

function posts(prefix: string) {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(prefix));
}

beforeEach(async () => {
  window.history.replaceState({}, '', '/book?service=mensajeria');
  // A trip the page restores on load (the "Cambiar a Moto" draft): El Capitolio
  // to the Hotel Nacional, so there is a price and "Solicitar".
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
    json(['moto', 'triciclo', 'auto', 'confort'].map(capsRow)),
  );
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  backend.onPath('/rest/v1/delivery_details', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: 'a1b2c3d4-0000-4000-8000-000000000001' }, { status: 201 });
  });
  // TG-117: a delivery and its package details go in one call (00733).
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
    const { p_ride } = req.body as { p_ride: Record<string, unknown> };
    return json({ ...p_ride, id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() });
  });
  await backend.signIn(RIDER);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
});

/** The page with a priced moto delivery and its form filled in. */
async function deliveryForm(fields: { description?: string; name?: string; phone?: string; weight?: string; length?: string }) {
  await renderScreen(BookPage);
  const request = await waitFor(() => {
    const button = getRequestButton();
    expect(isDisabled(button)).toBe(false);
    return button;
  }, WAIT_MS);
  if (fields.description !== undefined) await typeInto(getField('¿Qué envías?'), fields.description);
  if (fields.name !== undefined) await typeInto(getField('Nombre completo'), fields.name);
  if (fields.phone !== undefined) await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), fields.phone);
  if (fields.weight !== undefined) await typeInto(getField('0.5'), fields.weight);
  if (fields.length !== undefined) await typeInto(getField('Largo en cm'), fields.length);
  return request;
}

describe('web /book, the delivery form', () => {
  it('asks what is sent before booking', async () => {
    const request = await deliveryForm({ name: 'Ana Pérez', phone: '52223344' });
    await press(request);

    expect(screenText()).toContain(tr('book.delivery_description_required', { ns: 'web' }));
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  });

  it('says how long the description can be, instead of asking for it again', async () => {
    const request = await deliveryForm({ description: 'x'.repeat(1001), name: 'Ana Pérez', phone: '52223344' });
    expect(getField('¿Qué envías?').getAttribute('maxlength')).toBe('1000');
    await press(request);

    expect(screenText()).toContain(tr('book.delivery_description_too_long', { ns: 'web', max: 1000 }));
    expect(screenText()).not.toContain(tr('book.delivery_description_required', { ns: 'web' }));
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  });

  it('says how long the recipient name can be', async () => {
    const request = await deliveryForm({ description: 'Una caja', name: 'A'.repeat(201), phone: '52223344' });
    expect(getField('Nombre completo').getAttribute('maxlength')).toBe('200');
    await press(request);

    expect(screenText()).toContain(tr('book.delivery_name_too_long', { ns: 'web', max: 200 }));
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  });

  it('refuses a Cuban number with a digit missing', async () => {
    const request = await deliveryForm({ description: 'Una caja', name: 'Ana Pérez', phone: '5222334' });
    await press(request);

    expect(screenText()).toContain('Ingresa un número de teléfono válido para el destinatario');
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  });

  it('refuses a weight over 1000 kg', async () => {
    const request = await deliveryForm({ description: 'Una caja', name: 'Ana Pérez', phone: '52223344', weight: '2000' });
    await press(request);

    expect(screenText()).toContain(tr('book.delivery_weight_invalid', { ns: 'web' }));
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  });

  it('stores the phone with +53 and the package as typed', async () => {
    const request = await deliveryForm({ description: '  Una caja de zapatos ', name: ' Ana Pérez ', phone: '5222 3344', weight: '2.5', length: '40.2' });
    await press(request);

    // The ride and its package details go in one call (TG-117, 00733).
    await waitFor(() => expect(posts('/rest/v1/rpc/create_ride_with_delivery')).toHaveLength(1), WAIT_MS);
    const saved = (posts('/rest/v1/rpc/create_ride_with_delivery')[0]!.body as { p_delivery: Record<string, unknown> }).p_delivery;
    expect(posts('/rest/v1/delivery_details')).toHaveLength(0);
    expect(saved).toMatchObject({
      package_description: 'Una caja de zapatos',
      recipient_name: 'Ana Pérez',
      recipient_phone: '+5352223344',
      estimated_weight_kg: 2.5,
      package_length_cm: 41,
      delivery_vehicle_type: 'moto',
    });
  });
});

// TG-446: who works for two companies chose the other one and its order kept, and sent, the
// recipient of the first.
describe('web /book, a delivery and the company that pays it', { timeout: 30_000 }, () => {
  const COMPANIES = [
    { id: '00000000-0000-4000-8000-00000000c0a1', name: 'Dulcería Uno' },
    { id: '00000000-0000-4000-8000-00000000c0b2', name: 'Farmacia Dos' },
  ].map((company) => ({
    ...company, status: 'approved', monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0,
    allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
  }));
  const [ONE, TWO] = [COMPANIES[0]!.name, COMPANIES[1]!.name];
  const PERSONAL = 'Personal';
  const PARCEL = [
    ['Nombre completo', 'Ana Pérez'],
    ['+53 5XXXXXXX o 6XXXXXXX', '52223344'],
    ['¿Qué envías?', 'Una caja de dulces'],
    ['0.5', '2.5'],
    ['Largo en cm', '40'],
    ['Ancho en cm', '30'],
    ['Alto en cm', '20'],
    ['Ej: Tocar timbre, preguntar por Juan...', 'Preguntar por Ana en el portón'],
    ['Detalles de recogida para el conductor', 'Almacén del fondo'],
    ['Detalles del destino para el conductor', 'Apto 4, tocar a Ana'],
  ] as const;
  const NOTE = () => tr('book.delivery_emptied', { ns: 'web' });

  const written = () => PARCEL.map(([field]) => getField(field).value);
  const everything = PARCEL.map(([, value]) => value);
  const nothing = PARCEL.map(() => '');
  const pressed = (name: string | RegExp) => getButton(name).getAttribute('aria-pressed');
  const regions = () => [...document.querySelectorAll('.booking-estimate-card [role="status"]')];
  /** What a screen reader says of the change. */
  const said = () => regions().map((region) => region.textContent).join('|');
  async function writeParcel() {
    for (const [field, value] of PARCEL) await typeInto(getField(field), value);
    await press(getButton('Comida'));
    await press(getButton(/^Voy con el envío/));
  }
  async function open() {
    const request = await deliveryForm({});
    await waitFor(() => getButton(ONE), WAIT_MS);
    return request;
  }

  beforeEach(() => {
    backend.onPath('/rest/v1/corporate_employees', (req) =>
      restRowsResponse(req, COMPANIES.map((c) => ({ role: 'employee', corporate_account_id: c.id, corporate_accounts: c }))));
  });

  it('from one company to another: the parcel goes, the route stays, and one line says so', async () => {
    await open();
    await press(getButton(ONE));
    await writeParcel();
    expect(written()).toEqual(everything);
    // The region is there before it has anything to say: one that comes with its text is not always read.
    const [region, ...others] = regions();
    expect(others).toHaveLength(0);
    expect(region?.textContent).toBe('');

    await press(getButton(TWO));

    expect(pressed(TWO)).toBe('true');
    expect(written()).toEqual(nothing);
    expect(pressed('Comida')).toBe('false');
    expect(pressed('Pequeño')).toBe('true');
    expect(pressed(/^Voy con el envío/)).toBe('false');
    expect(screenText()).not.toContain('Ana');
    expect(regions()).toHaveLength(1);
    expect(regions()[0]).toBe(region);
    expect(region!.textContent).toBe(NOTE());
    expect(screenText().split(NOTE())).toHaveLength(2);
    // Below the buttons: a line above them moved them under the finger, and a double tap chose another payer.
    expect(getButton(TWO).compareDocumentPosition(region!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The route was chosen on the map, not for a company.
    expect(screenText()).toContain('Paseo del Prado');
    expect(screenText()).toContain('Calle 21 y O');
  });

  it('the line goes with the first thing written, and is said again the next time', async () => {
    await open();
    await press(getButton(ONE));
    await writeParcel();
    await press(getButton(TWO));
    await typeInto(getField('Nombre completo'), 'Luis Gómez');
    expect(said()).toBe('');

    await press(getButton(ONE));
    expect(written()).toEqual(nothing);
    expect(said()).toBe(NOTE());
  });

  it('the same company again changes nothing', async () => {
    await open();
    await press(getButton(ONE));
    await writeParcel();
    await press(getButton(ONE));

    expect(written()).toEqual(everything);
    expect(pressed('Comida')).toBe('true');
    expect(pressed(/^Voy con el envío/)).toBe('true');
    expect(said()).toBe('');
  });

  it('from Personal to a company: what the person just wrote stays', async () => {
    await open();
    await writeParcel();
    await press(getButton(ONE));

    expect(pressed(ONE)).toBe('true');
    expect(written()).toEqual(everything);
    expect(said()).toBe('');
  });

  it('from a company to Personal: the parcel of the company goes', async () => {
    await open();
    await press(getButton(ONE));
    await writeParcel();
    await press(getButton(PERSONAL));

    expect(pressed(PERSONAL)).toBe('true');
    expect(written()).toEqual(nothing);
    expect(said()).toBe(NOTE());
  });

  it('a company changed with nothing written: no line, and the error of a field goes', async () => {
    const request = await open();
    await press(getButton(ONE));
    await press(request);
    expect(screenText()).toContain(tr('book.delivery_description_required', { ns: 'web' }));

    await press(getButton(TWO));
    expect(screenText()).not.toContain(tr('book.delivery_description_required', { ns: 'web' }));
    expect(getField('¿Qué envías?').getAttribute('aria-invalid')).toBeNull();
    expect(said()).toBe('');
  });

  const service = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('.book-service-pick')].find((b) => name.test(b.textContent ?? ''))!;

  it('only a note for the driver written: it goes too, and the line says so', async () => {
    await open();
    await press(getButton(ONE));
    await typeInto(getField('Detalles del destino para el conductor'), 'Apto 4, tocar a Ana');
    await press(getButton(TWO));

    expect(getField('Detalles del destino para el conductor').value).toBe('');
    expect(said()).toBe(NOTE());
  });

  it('the notes of a passenger ride stay when the company changes', async () => {
    await open();
    await press(service(/^Moto/));
    await press(getButton(ONE));
    await typeInto(getField('Detalles de recogida para el conductor'), 'Portón verde');
    await press(getButton(TWO));

    expect(getField('Detalles de recogida para el conductor').value).toBe('Portón verde');
    expect(said()).toBe('');
  });

  it('the line is said once: not again when the delivery comes back, nor when the trip is priced again', async () => {
    await open();
    const [region] = regions();
    const heard: string[] = [];
    const listener = new MutationObserver(() => { if (region!.textContent) heard.push(region!.textContent); });
    listener.observe(region!, { childList: true, characterData: true, subtree: true });
    await press(getButton(ONE));
    await writeParcel();
    await press(getButton(TWO));
    // Another route, another price: the fare goes and comes back, and the region is the same one.
    await press(getButton('Intercambiar origen y destino'));
    await waitFor(() => getButton(TWO), WAIT_MS);
    expect(regions()).toHaveLength(1);
    expect(regions()[0]).toBe(region);
    expect(said()).toBe(NOTE());

    await press(service(/^Moto/));
    await press(service(/^Mensajería/));
    listener.disconnect();
    expect(heard).toEqual([NOTE()]);
    expect(said()).toBe('');
  });

  it('a vehicle that cannot take an empty parcel goes back to the moto', async () => {
    // Only the moto and the car take food; the car takes nothing else.
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('moto'), { ...capsRow('auto'), accepted_categories: ['comida'] }]));
    backend.onPath('/rest/v1/service_type_configs', (req) =>
      restRowsResponse(req, /slug=eq\.(moto|auto)_standard/.test(req.path) ? [MOTO_CONFIG] : []));
    await open();
    await press(getButton(ONE));
    await writeParcel();
    await press(getButton(/^Auto580 CUP/));
    expect(document.querySelector('#delivery-vehicle [aria-pressed="true"]')!.textContent).toMatch(/^Auto/);

    await press(getButton(TWO));
    expect(document.querySelector('#delivery-vehicle [aria-pressed="true"]')!.textContent).toMatch(/^Moto/);
  });

  it('the company changed while a ride is chosen: the delivery form comes back empty', async () => {
    await open();
    await press(getButton(ONE));
    await writeParcel();
    await press(service(/^Moto/));
    await press(getButton(TWO));
    expect(screenText()).not.toContain(NOTE());

    await press(service(/^Mensajería/));
    expect(written()).toEqual(nothing);
    expect(said()).toBe(NOTE());
  });
});
