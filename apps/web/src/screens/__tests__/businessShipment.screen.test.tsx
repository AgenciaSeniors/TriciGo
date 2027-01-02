// ============================================================
// /negocios (TG-446, S10): a business of the pilot asks for a shipment, from
// its first field to how it goes.
//
// The backend is the fake Supabase over HTTP: the services are the real ones,
// and the server of the test books once per key, as 00848 does.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { act, type AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupScreens, flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { businessDeliveryService } from '@tricigo/api';
import { clearPoiCaches, formatTRC } from '@tricigo/utils';

const navigation = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/negocios',
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('next/dynamic', async () => {
  const { default: PointMap } = await import('@/app/profile/saved-locations/SavedLocationsMap');
  return { default: () => PointMap };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);

import BusinessShipmentsPage from '@/app/negocios/page';
import { keepRequest, keptRequest, parkedRequest } from '@/components/company/shipmentRequest';
import { I18nProvider } from '@/app/providers';
import { onActiveRideChanged } from '@/lib/activeRideSignal';
import { finishStyle, onMap, resetMapbox, theMap } from './support/fakeMapbox';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { id: uuid(1), phone: '+5355550101' };
const LUIS = { id: uuid(2), phone: '+5355550102' };
const t = (key: string, options?: Record<string, unknown>) => tr(`business_shipment.${key}`, { ns: 'web', ...options });

const AZUL = { id: uuid(901), name: 'Taller Azul', status: 'approved', role: 'employee', can_book: true };
const FLOR = { id: uuid(902), name: 'Floristería Sur', status: 'approved', role: 'employee', can_book: true };
const place = (n: number, business: string, name: string) => ({
  id: uuid(4_000 + n), corporate_account_id: business, name, address: `Calle ${n} e/ A y B, Plaza de la Revolución, La Habana`, lat: 23.14, lng: -82.383 - n / 1000, instructions: null, is_active: true,
});
const CAPITOLIO = { place_name: 'Capitolio Nacional', address: 'La Habana Vieja, La Habana', latitude: 23.1352, longitude: -82.3597 };
const CAPITOLIO_FULL = 'Capitolio Nacional, Prado e/ Dragones y San José, La Habana Vieja, La Habana';
const ROSA = { name: 'Rosa Prueba', phone: '5 555-0199' };

interface Ride { id: string; customer_id: string; corporate_account_id: string; ride_mode: string; status: string; estimated_fare_cup: number; final_fare_cup: null; pickup_address: string; dropoff_address: string; created_at: string }

let backend: FakeSupabase;
let businesses: (typeof AZUL)[];
let pickups: ReturnType<typeof place>[];
let rides: Ride[];
/** The next price, and how many were given. */
let fare: number;
let quotes: number;
let funds: boolean;
let booked: Map<string, Ride>;
/** The keys the server will not take any more. */
let closed: Set<string>;
/** What happens to a booking: the server does its part and the answer is lost, or it says no. */
let booking: 'ok' | 'lost' | 'never arrives' | { details: string; hint?: string };
let quoteRefusal: { status: number; error: string } | null;
/** While it is a list, each price waits there for the test to let it go. */
let held: (() => void)[] | null;

const query = (req: FakeRequest) => new URL(req.path, 'https://screen-test.invalid').searchParams;
const sent = (path: string) => backend.requests.filter((req) => req.path.startsWith(path)).map((req) => req.body as Record<string, unknown>);
const bookings = () => sent('/rest/v1/rpc/book_business_delivery');
const asked = () => sent('/functions/v1/quote-business-delivery');

beforeEach(async () => {
  vi.useRealTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  clearPoiCaches();
  resetMapbox();
  localStorage.clear();
  sessionStorage.clear();
  businesses = [AZUL];
  pickups = [place(1, AZUL.id, 'Almacén'), place(2, AZUL.id, 'Sucursal de 23'), place(3, FLOR.id, 'Puesto de flores')];
  rides = [];
  fare = 1_200;
  quotes = 0;
  funds = true;
  booked = new Map();
  closed = new Set();
  booking = 'ok';
  quoteRefusal = null;
  held = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_business_parcel', () => json(null));
  backend.onPath('/rest/v1/rpc/get_business_pending', () => json(null));
  backend.onPath('/rest/v1/rpc/get_my_businesses', () => json(businesses));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json(['moto', 'auto'].map((vehicle_type) => ({
    vehicle_type, max_weight_kg: vehicle_type === 'moto' ? 20 : 200, max_length_cm: 100, max_width_cm: 100, max_height_cm: 100,
    accepted_categories: ['documentos', 'comida', 'paquete_pequeno', 'paquete_grande', 'fragil'], available_count: 3,
  }))));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => json((req.body as { p_lat: number }).p_lat.toFixed(3) === '23.135'
    ? [{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'La Habana Vieja' }]
    : [{ main_street: 'Reina', cross_streets: ['Águila', 'Ángeles'], municipality: 'Centro Habana' }]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...CAPITOLIO, matchedCategory: 'tourism', source: 'google' }] }));
  backend.onPath('/rest/v1/business_pickups', (req) => json(pickups.filter((one) => one.is_active && `eq.${one.corporate_account_id}` === query(req).get('corporate_account_id'))));
  backend.onPath('/rest/v1/rides', (req) => {
    const id = query(req).get('id');
    return restRowsResponse(req, id
      ? rides.filter((ride) => `eq.${ride.id}` === id)
      : rides.filter((ride) => `eq.${ride.customer_id}` === query(req).get('customer_id') && query(req).get('status')!.includes(ride.status)));
  });
  backend.onFunction('quote-business-delivery', async () => {
    const id = `quote-${++quotes}`;
    if (held) await new Promise<void>((go) => { held!.push(go); });
    if (quoteRefusal) return json({ error: quoteRefusal.error, message: 'Frase del servidor.' }, { status: quoteRefusal.status });
    return json({ quote_id: id, fare_cup: fare, surge_multiplier: 1, distance_m: 6_400, duration_s: 700, expires_at: '2020-01-01T00:00:00Z', enough_funds: funds });
  });
  backend.onPath('/rest/v1/rpc/settle_business_request', (req) => {
    const key = (req.body as { p_request_key: string }).p_request_key;
    const ride = booked.get(key);
    if (!ride) closed.add(key);
    return json(ride ? { result: 'booked', ride_id: ride.id, status: ride.status, fare_cup: ride.estimated_fare_cup } : { result: 'closed' });
  });
  backend.onPath('/rest/v1/rpc/book_business_delivery', (req) => {
    const body = req.body as Record<string, string>;
    const known = booked.get(body.p_request_key!);
    if (!known) {
      if (closed.has(body.p_request_key!)) return json({ code: 'P0001', message: 'Frase del servidor.', details: 'business_request_closed', hint: null }, { status: 400 });
      if (booking === 'never arrives') throw new TypeError('Failed to fetch');
      if (typeof booking === 'object') return json({ code: 'P0001', message: 'Frase del servidor.', details: booking.details, hint: booking.hint ?? null }, { status: 400 });
    }
    const ride = known ?? {
      id: uuid(7_000 + booked.size), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'searching', estimated_fare_cup: fare, final_fare_cup: null,
      pickup_address: pickups[0]!.address, dropoff_address: body.p_dropoff_address!, created_at: new Date().toISOString(),
    };
    if (!known) { booked.set(body.p_request_key!, ride); rides.push(ride); }
    if (booking === 'lost') throw new TypeError('Failed to fetch');
    return json({ ride_id: ride.id, status: ride.status, fare_cup: ride.estimated_fare_cup, repeated: !!known });
  });
  await backend.signIn(ANA);
});

async function open(until = t('step_parcel')) {
  await renderScreen(BusinessShipmentsPage);
  await waitFor(() => expect(screenText()).toContain(until), 8_000);
  await flush();
}
/** The field of a label: the two steps have fields with a label inside another one's. */
const field = (key: string) => getField(t(key));
const select = (key: string) => (getByText(t(key)) as HTMLLabelElement).control as HTMLSelectElement;
const continueTo = (key: string) => press(getButton(t(key)));
async function fillParcel(placeName = 'Almacén') {
  await selectOption(select('pickup_place'), pickups.find((one) => one.name === placeName)!.id);
  await typeInto(field('recipient'), ROSA.name);
  await typeInto(field('mobile'), ROSA.phone);
  await typeInto(field('description'), 'Caja de prueba');
}
const addressField = () => document.querySelector<HTMLInputElement>(`[placeholder="${tr('business_places.address_placeholder', { ns: 'web' })}"]`)!;
async function fillDestination() {
  await typeInto(addressField(), 'Capitolio');
  await press(await waitFor(() => getByText('Capitolio Nacional'), 8_000));
  await waitFor(() => expect(screenText()).toContain(CAPITOLIO_FULL), 8_000);
}
const confirmButton = () => document.getElementById('shipment-confirm') as HTMLButtonElement;
const priced = (amount = fare) => waitFor(() => expect(confirmButton().textContent).toBe(t('confirm', { price: formatTRC(amount) })), 8_000);
async function toPrice() {
  await fillParcel();
  await continueTo('to_destination');
  await fillDestination();
  await continueTo('to_price');
  await waitFor(() => expect(screenText()).toContain(t('step_confirm')), 8_000);
}
const inProgress = () => waitFor(() => expect(screenText()).toContain(tr('active_ride_banner.status_searching', { ns: 'web' })), 8_000);

describe('a shipment from the first field to the driver', { timeout: 30_000 }, () => {
  it('goes from the place to the driver with the price of the server, and sends nothing before it is confirmed', async () => {
    await open();
    expect(screenText()).toContain(AZUL.name);
    await fillParcel();
    await typeInto(field('weight'), '2,5');
    await typeInto(field('length'), '12,1');
    await typeInto(field('instructions'), '  No doblar ');
    await selectOption(select('category'), 'fragil');
    await continueTo('to_destination');
    expect(document.activeElement?.textContent).toBe(t('step_destination'));
    await fillDestination();
    await typeInto(field('notes'), 'Piso 2\nTocar el timbre');
    await continueTo('to_price');
    await priced();
    for (const text of ['Almacén', ROSA.name, 'Caja de prueba', 'No doblar', 'Frágil', CAPITOLIO_FULL, 'Tocar el timbre', '6.4 km']) expect(screenText()).toContain(text);
    expect(asked()).toEqual([{
      corporate_account_id: AZUL.id, service_type: 'moto_standard', pickup: { lat: pickups[0]!.lat, lng: pickups[0]!.lng }, dropoff: { lat: CAPITOLIO.latitude, lng: CAPITOLIO.longitude },
    }]);
    expect(bookings()).toEqual([]);

    await press(confirmButton());
    await inProgress();
    expect(bookings()).toEqual([expect.objectContaining({
      p_quote_id: 'quote-1', p_pickup_id: pickups[0]!.id, p_dropoff_address: CAPITOLIO_FULL, p_recipient_name: ROSA.name, p_recipient_phone: '+5355550199', p_description: 'Caja de prueba',
      p_category: 'fragil', p_weight_kg: 2.5, p_length_cm: 13, p_width_cm: null, p_height_cm: null, p_dropoff_notes: 'Piso 2\nTocar el timbre', p_instructions: 'No doblar',
    })]);
    expect(document.querySelector(`a[href="/track/${rides[0]!.id}"]`)?.textContent).toBe(t('follow'));
    expect(document.activeElement?.textContent).toBe(t('your_shipment'));
    // The address of a customer does not stay in the computer of the shop.
    expect(JSON.stringify(localStorage)).not.toContain('Capitolio');
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
  });

  it('a second press before the answer is the same shipment', async () => {
    await open();
    await toPrice();
    await priced();
    await act(async () => { confirmButton().click(); confirmButton().click(); });
    await inProgress();
    expect(bookings()).toHaveLength(1);
  });

  it('follows it until it ends, and then another one starts empty', async () => {
    rides = [{ id: uuid(7_500), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'in_progress', estimated_fare_cup: 900, final_fare_cup: null, pickup_address: 'Calle 1', dropoff_address: 'Calle 2', created_at: new Date().toISOString() }];
    await open(tr('active_ride_banner.status_in_progress_delivery', { ns: 'web' }));
    expect(queryAllButtons(t('another'))).toEqual([]);
    rides[0]!.status = 'completed';
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screenText()).toContain(t('delivered')), 8_000);
    // Another look at the tab does not take it away before it was read.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(screenText()).toContain(t('delivered'));
    await press(getButton(t('another')));
    await waitFor(() => expect(field('recipient').value).toBe(''), 8_000);
  });

  it.each([['canceled', 'canceled'], ['completed', 'delivered']])('one that was %s while the tab was hidden says so', async (status, textKey) => {
    rides = [{ id: uuid(7_500), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'searching', estimated_fare_cup: 900, final_fare_cup: null, pickup_address: 'Calle 1', dropoff_address: 'Calle 2', created_at: new Date().toISOString() }];
    await open(tr('active_ride_banner.status_searching', { ns: 'web' }));
    rides[0]!.status = status;
    // The notice of the site over this page is told, so it does not go on saying that there is one in progress.
    const told = vi.fn();
    const stop = onActiveRideChanged(told);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain(t(textKey)), 8_000);
    expect(screenText()).not.toContain(t('step_parcel'));
    await waitFor(() => expect(told).toHaveBeenCalled());
    stop();
  });
});

describe('what the form does not let through', { timeout: 30_000 }, () => {
  it.each([
    ['recipient', '123', 'invalid_recipient'], ['mobile', '72000000', 'invalid_mobile'], ['mobile', '+14085550101', 'invalid_mobile'], ['description', '...', 'invalid_description'],
    ['instructions', 'A\tB', 'invalid_instructions'], ['weight', '0.001', 'invalid_weight'], ['weight', '1001', 'invalid_weight'], ['length', '0', 'invalid_size'], ['width', '2 kg', 'invalid_size'],
  ])('%s: %s', async (key, value, error) => {
    await open();
    await fillParcel();
    await typeInto(field(key), value);
    await continueTo('to_destination');
    expect(document.activeElement).toBe(field(key));
    expect(screenText()).toContain(t(error));
    expect(screenText()).not.toContain(t('step_destination'));
  });

  it('asks for the place first, and never picks one of several by itself', async () => {
    await open();
    await continueTo('to_destination');
    expect(document.activeElement).toBe(select('pickup_place'));
    expect(select('pickup_place').value).toBe('');
  });

  it('with one place there is nothing to choose, and its address is there to check', async () => {
    pickups = [place(1, AZUL.id, 'Almacén')];
    await open();
    expect(select('pickup_place').value).toBe(pickups[0]!.id);
    expect(screenText()).toContain('Calle 1 e/ A y B');
  });

  it('the place that is left is not chosen in the name of the one that is gone', async () => {
    await open();
    await selectOption(select('pickup_place'), pickups[0]!.id);
    pickups = pickups.slice(1);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain(t('error.place_gone')), 8_000);
    await flush();
    expect(select('pickup_place').value).toBe('');
  });

  it('the map of the destination opens around the shop', async () => {
    pickups = [{ ...place(1, AZUL.id, 'Almacén'), lat: 20.02, lng: -75.83 }];
    await open();
    await fillParcel();
    await continueTo('to_destination');
    await finishStyle();
    const { lat, lng } = theMap().getCenter();
    expect([lat.toFixed(2), lng.toFixed(2)]).toEqual(['20.02', '-75.83']);
  });

  it('a destination needs a point in Cuba: a text alone does not go on', async () => {
    await open();
    await fillParcel();
    await continueTo('to_destination');
    await typeInto(addressField(), 'Calle 15 al lado del parque');
    await continueTo('to_price');
    expect(screenText()).toContain(t('invalid_address'));
    expect(document.activeElement).toBe(addressField());
    await press(getButton(tr('business_places.pick', { ns: 'web' })));
    await finishStyle();
    await onMap('click', { lngLat: { lat: 25.76, lng: -80.19 } });
    await continueTo('to_price');
    expect(screenText()).toContain(t('error.outside'));
    await onMap('click', { lngLat: { lat: 23.1302, lng: -82.3702 } });
    await waitFor(() => expect(screenText()).toContain('Reina e/ Águila y Ángeles'), 8_000);
    await continueTo('to_price');
    await priced();
    expect(asked()[0]).toMatchObject({ dropoff: { lat: 23.1302, lng: -82.3702 } });
  });

  it('going back while the street is looked for does not jump to the price', async () => {
    let streetFound: (() => void) | undefined;
    await open();
    await fillParcel();
    await continueTo('to_destination');
    await press(getButton(tr('business_places.pick', { ns: 'web' })));
    await finishStyle();
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', async () => {
      await new Promise<void>((go) => { streetFound = go; });
      return json([{ main_street: 'Reina', cross_streets: ['Águila', 'Ángeles'], municipality: 'Centro Habana' }]);
    });
    await onMap('click', { lngLat: { lat: 23.1302, lng: -82.3702 } });
    await act(async () => { getButton(t('to_price')).click(); });
    await act(async () => { getButton(t('back')).click(); });
    await waitFor(() => expect(streetFound).toBeDefined(), 8_000);
    await act(async () => { streetFound!(); await new Promise((go) => { setTimeout(go, 3_500); }); });
    expect(screenText()).toContain(t('step_parcel'));
    expect(asked()).toEqual([]);
  });

  it('goes back and forth without losing what was written', async () => {
    await open();
    await toPrice();
    await priced();
    await press(getButton(t('edit_parcel')));
    expect(field('recipient').value).toBe(ROSA.name);
    await typeInto(field('weight'), '50');
    await continueTo('to_destination');
    expect(screenText()).toContain(CAPITOLIO_FULL);
    await continueTo('to_price');
    await priced();
    // The moto cannot take it any more: the price is of one that can.
    expect(asked().map((one) => one.service_type)).toEqual(['moto_standard', 'auto_standard']);
  });
});

describe('another business, another person', { timeout: 30_000 }, () => {
  const business = () => select('business');

  it('with two businesses none is chosen, and A → B → A starts empty', async () => {
    businesses = [AZUL, FLOR];
    await open(t('select_business'));
    expect(screenText()).not.toContain(t('step_parcel'));
    await selectOption(business(), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    await toPrice();
    await priced();
    await selectOption(business(), FLOR.id);
    await waitFor(() => expect(screenText()).toContain('Puesto de flores'), 8_000);
    for (const text of ['Almacén', ROSA.name, 'Caja de prueba', 'Capitolio', formatTRC(fare)]) expect(screenText()).not.toContain(text);
    await selectOption(business(), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    for (const key of ['recipient', 'mobile', 'description']) expect(field(key).value).toBe('');
    expect(select('pickup_place').value).toBe('');
  });

  const loses = async (...left: (typeof AZUL)[]) => {
    businesses = left;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
  };

  it('taken out of the one they picked, the page goes on with the one they have left, and starts empty', async () => {
    businesses = [AZUL, FLOR];
    await open(t('select_business'));
    await selectOption(business(), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    await fillParcel();
    await loses(FLOR);
    await waitFor(() => expect(screenText()).toContain('Puesto de flores'), 8_000);
    expect(screenText()).toContain(FLOR.name);
    for (const text of [AZUL.name, 'Almacén']) expect(screenText()).not.toContain(text);
    for (const key of ['recipient', 'mobile', 'description']) expect(field(key).value).toBe('');
  });

  it('with more than one left, it asks which', async () => {
    const PAN = { ...FLOR, id: uuid(903), name: 'Panadería Norte' };
    businesses = [AZUL, FLOR, PAN];
    await open(t('select_business'));
    await selectOption(business(), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    await loses(FLOR, PAN);
    await waitFor(() => expect(screenText()).not.toContain('Almacén'), 8_000);
    expect(business().value).toBe('');
    expect([...business().options].map((option) => option.text)).toEqual([t('select_business'), FLOR.name, PAN.name]);
  });

  it('but what they asked for there and had no answer stays until it has one', async () => {
    businesses = [AZUL, FLOR];
    booking = 'never arrives';
    await open(t('select_business'));
    await selectOption(business(), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    await loses(FLOR);
    expect(screenText()).toContain(t('unanswered'));
    expect(screenText()).toContain(AZUL.name);
    await press(getButton(t('leave')));
    await waitFor(() => expect(screenText()).toContain('Puesto de flores'), 8_000);
    expect(screenText()).not.toContain(t('unanswered'));
    for (const key of ['recipient', 'mobile', 'description']) expect(field(key).value).toBe('');
  });

  it('the price of the first business that comes late is not the one of the second', async () => {
    businesses = [AZUL, FLOR];
    await open(t('select_business'));
    await selectOption(business(), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    held = [];
    await toPrice();
    await waitFor(() => expect(held).toHaveLength(1), 8_000);
    await selectOption(business(), FLOR.id);
    await waitFor(() => expect(screenText()).toContain('Puesto de flores'), 8_000);
    await act(async () => { held![0]!(); });
    await flush();
    expect(screenText()).not.toContain(formatTRC(fare));
    expect(field('recipient').value).toBe('');
  });

  it('the price of the vehicle that was chosen before does not replace the one of the last', async () => {
    await open();
    held = [];
    await toPrice();
    await waitFor(() => expect(held).toHaveLength(1), 8_000);
    await press(getButton(tr('book.vehicle_auto', { ns: 'web' })));
    await waitFor(() => expect(held).toHaveLength(2), 8_000);
    // The first one asked is the last one to answer.
    await act(async () => { held![1]!(); });
    await priced();
    await act(async () => { held![0]!(); });
    await flush();
    await press(confirmButton());
    await inProgress();
    expect(asked()[1]).toMatchObject({ service_type: 'auto_standard' });
    expect(bookings()[0]!.p_quote_id).toBe('quote-2');
  });

  it('another person in the same tab reads nothing of the first, not even what had no answer', async () => {
    booking = 'never arrives';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    expect(JSON.stringify(sessionStorage)).toContain(ROSA.name);
    await act(async () => { await backend.signIn(LUIS); });
    await waitFor(() => expect(screenText()).toContain(t('step_parcel')), 8_000);
    expect(screenText()).not.toContain(ROSA.name);
    expect(field('recipient').value).toBe('');
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
  });

  it('another person who signs in on any other page erases it too', async () => {
    booking = 'never arrives';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    await cleanupScreens();
    await renderScreen(() => <I18nProvider><p>Otra página</p></I18nProvider>);
    await flush();
    expect(JSON.stringify(sessionStorage)).toContain(ROSA.name);
    await act(async () => { await backend.signIn(LUIS); });
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
  });

  it('a place out of use leaves the form, and nobody puts another one in its name', async () => {
    await open();
    await toPrice();
    await priced();
    pickups[0]!.is_active = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain(t('error.place_gone')), 8_000);
    expect(select('pickup_place').value).toBe('');
    expect(field('recipient').value).toBe(ROSA.name);
    expect(bookings()).toEqual([]);
  });
});

/** Every answer of `fn` takes `ms` of the clock of the page. Says how many were on their way at once, at most. */
function slowly(path: string, ms: number, answer: (req: FakeRequest) => Response) {
  const seen = { now: 0, most: 0 };
  backend.onPath(path, async (req) => {
    seen.now += 1;
    seen.most = Math.max(seen.most, seen.now);
    await new Promise<void>((go) => { const timer = setInterval(() => { clearInterval(timer); go(); }, ms); });
    seen.now -= 1;
    return answer(req);
  });
  return seen;
}
const pass = async (seconds: number) => {
  for (let n = 0; n < seconds; n += 1) { await act(async () => { vi.advanceTimersByTime(1_000); }); await flush(); }
};

describe('the parcel of a shipment that is on the page', { timeout: 30_000 }, () => {
  const p = (key: string, options?: Record<string, unknown>) => tr(`business_parcel.${key}`, { ns: 'web', ...options });
  const PARCEL = '/rest/v1/rpc/get_business_parcel';
  const problem = (change: Record<string, unknown> = {}) => ({
    ride_id: uuid(7_001), kind: 'delivery', outbound_ride_id: null, state: 'waiting', reason: 'nobody_there', note: null, instructions: null,
    reported_at: '2026-12-30T15:00:00Z', state_since: '2026-12-30T15:00:00Z', wait_left_s: 1_265, failed_contacts: 2, return: null, ...change,
  });
  const broken = () => json({ code: 'XX000', message: 'x' }, { status: 500 });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    rides = [{
      id: uuid(7_001), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'in_progress', estimated_fare_cup: 1_700, final_fare_cup: null,
      pickup_address: 'Capitolio', dropoff_address: 'Calle 23 #100, Vedado', created_at: '2026-12-30T14:11:00Z',
    }];
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each([11_000, 16_000])('with answers of %i ms the shop still sees that it was not delivered', async (ms) => {
    const seen = slowly(PARCEL, ms, () => json(problem()));
    await open(t('your_shipment'));
    await pass(40);
    expect(screenText()).toContain(p('reason_nobody_there'));
    expect(seen.most).toBe(1);
  });

  it('a parcel that could not be read says so, can be tried again, and is asked for until it is known', async () => {
    backend.onPath(PARCEL, broken);
    await open(p('failed'));
    rides[0]!.status = 'completed';
    await pass(11);
    await waitFor(() => expect(screenText()).toContain(p('finished')), 8_000);
    expect(screenText()).toContain(p('failed'));
    const before = sent(PARCEL).length;
    await press(getButton(tr('retry')));
    await waitFor(() => expect(sent(PARCEL).length).toBeGreaterThan(before), 8_000);
    await waitFor(() => expect(screenText()).toContain(p('failed')), 8_000);
    // By itself, with the ride over.
    backend.onPath(PARCEL, () => json(problem({ state: 'returned', wait_left_s: null })));
    await pass(11);
    await waitFor(() => expect(screenText()).toContain(p('returned_text')), 8_000);
    expect(screenText()).not.toContain(p('failed'));
  });

  it('what was known stays, and says that it is from before', async () => {
    backend.onPath(PARCEL, () => json(problem()));
    await open(p('reason_nobody_there'));
    backend.onPath(PARCEL, broken);
    await pass(11);
    await waitFor(() => expect(screenText()).toContain(p('stale')), 8_000);
    expect(screenText()).toContain(p('reason_nobody_there'));
    backend.onPath(PARCEL, () => json(problem({ state: 'support', wait_left_s: null })));
    await pass(11);
    await waitFor(() => expect(screenText()).toContain(p('support_text')), 8_000);
    expect(screenText()).not.toContain(p('stale'));
  });
});

describe('an answer that is lost', { timeout: 30_000 }, () => {
  it('asked again with the same key, it is the same shipment', async () => {
    booking = 'lost';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    await press(getButton(t('check')));
    await flush();
    expect(screenText()).toContain(t('unanswered'));
    booking = 'ok';
    await press(getButton(t('check')));
    await inProgress();
    expect(bookings()).toHaveLength(3);
    expect(new Set(bookings().map((one) => JSON.stringify(one))).size).toBe(1);
    expect(booked.size).toBe(1);
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
  });

  it('a page that was loaded again shows the shipment there is, without asking for it', async () => {
    booking = 'lost';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    await cleanupScreens();
    await open(tr('active_ride_banner.status_searching', { ns: 'web' }));
    expect(bookings()).toHaveLength(1);
    await waitFor(() => expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name), 8_000);
  });

  it('the return that is on its way gives the code to receive it, and is not over until its parcel says so', async () => {
    const p = (key: string) => tr(`business_parcel.${key}`, { ns: 'web' });
    const [outbound, back] = [uuid(7_001), uuid(7_002)];
    let state = 'on_board';
    const parcel = { reason: null, note: null, instructions: null, reported_at: null, state_since: null, wait_left_s: null, failed_contacts: 0 };
    const way = { status: 'moved', basis: 'shop', authorized_at: '2026-12-30T15:10:00Z', ride_id: back, fare_cup: 1_700, covered_cup: 1_700, code: '7733', failure: null };
    backend.onPath('/rest/v1/rpc/get_business_parcel', (req) => json((req.body as { p_ride_id: string }).p_ride_id === back
      ? { ...parcel, ride_id: back, kind: 'return', outbound_ride_id: outbound, state, return: null }
      : { ...parcel, ride_id: outbound, kind: 'delivery', outbound_ride_id: null, state: 'return_authorized', return: way }));
    rides = [{
      id: back, customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'in_progress', estimated_fare_cup: 1_700, final_fare_cup: null,
      pickup_address: 'Capitolio', dropoff_address: pickups[0]!.address, created_at: '2026-12-30T15:11:00Z',
    }];
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await open(p('return_moving'));
      await waitFor(() => expect(screenText()).toContain('7733'), 8_000);
      rides[0]!.status = 'completed';
      await act(async () => { vi.advanceTimersByTime(11_000); });
      await waitFor(() => expect(screenText()).toContain(p('finished')), 8_000);
      expect(queryAllButtons(t('another'))).toEqual([]);
      state = 'returned';
      await act(async () => { vi.advanceTimersByTime(11_000); });
      await waitFor(() => expect(screenText()).toContain(p('returned_text')), 8_000);
      expect(queryAllButtons(t('another'))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page that was loaded again still holds the one that never arrived, for the business it was for', async () => {
    businesses = [AZUL, FLOR];
    booking = 'never arrives';
    await open(t('select_business'));
    await selectOption(select('business'), AZUL.id);
    await waitFor(() => expect(screenText()).toContain('Almacén'), 8_000);
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    expect(select('business').disabled).toBe(true);
    await cleanupScreens();
    await open(t('unanswered'));
    booking = 'ok';
    await press(getButton(t('check')));
    await inProgress();
    expect(new Set(bookings().map((one) => one.p_request_key)).size).toBe(1);
  });

  it('can be left when there is none, with everything written', async () => {
    booking = 'never arrives';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    // One that ended before, to another address, is not this one.
    rides = [{ id: uuid(7_500), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'completed', estimated_fare_cup: fare, final_fare_cup: null, pickup_address: 'Calle 1', dropoff_address: 'Calle 2', created_at: new Date().toISOString() }];
    await press(getButton(t('leave')));
    await priced();
    expect(screenText()).toContain(ROSA.name);
    booking = 'ok';
    await press(confirmButton());
    await inProgress();
    const [first, second] = bookings();
    expect(second!.p_request_key).not.toBe(first!.p_request_key);
    expect(second!.p_quote_id).toBe('quote-2');
  });

  const withoutAnswer = async (how: 'lost' | 'never arrives') => {
    booking = how;
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
  };
  const closings = () => sent('/rest/v1/rpc/settle_business_request');

  it('leaving finds the one that ended while it looked: no list of shipments has it', async () => {
    await withoutAnswer('lost');
    rides[0]!.status = 'completed';
    // In progress when the ones that ended are read, and over when the ones in progress are.
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, query(req).get('id') ? rides : []));
    await press(getButton(t('leave')));
    await waitFor(() => expect(screenText()).toContain(t('delivered')), 8_000);
    expect(booked.size).toBe(1);
    expect(queryAllButtons(t('confirm', { price: formatTRC(fare) }))).toEqual([]);
  });

  it('once it was left, the request that arrives late books nothing', async () => {
    await withoutAnswer('never arrives');
    await press(getButton(t('leave')));
    await priced();
    booking = 'ok';
    await expect(businessDeliveryService.book(bookings()[0]!.p_request_key as string, 'quote-1', { pickupId: pickups[0]!.id } as never)).rejects.toMatchObject({ code: 'BUSINESS_REQUEST_CLOSED' });
    expect(booked.size).toBe(0);
    await press(confirmButton());
    await inProgress();
    expect(booked.size).toBe(1);
  });

  it('without an answer of the server it is not left: the same key and the same data go again', async () => {
    await withoutAnswer('never arrives');
    backend.onPath('/rest/v1/rpc/settle_business_request', () => { throw new TypeError('Failed to fetch'); });
    await press(getButton(t('leave')));
    await waitFor(() => expect(screenText()).toContain(t('error.network')), 8_000);
    expect(screenText()).toContain(t('unanswered'));
    expect(JSON.stringify(sessionStorage)).toContain(ROSA.name);
    booking = 'ok';
    await press(getButton(t('check')));
    await inProgress();
    const [first, second] = bookings();
    expect(second).toEqual(first);
  });

  it('a second try that is refused closes the first one before there can be another', async () => {
    await withoutAnswer('never arrives');
    booking = { details: 'business_insufficient_funds' };
    await press(getButton(t('check')));
    await waitFor(() => expect(screenText()).toContain(t('error.funds')), 8_000);
    expect(closings()).toEqual([{ p_account_id: AZUL.id, p_request_key: bookings()[0]!.p_request_key }]);
  });

  it('a second try that is refused, and cannot be closed, still waits for an answer', async () => {
    await withoutAnswer('never arrives');
    booking = { details: 'business_insufficient_funds' };
    backend.onPath('/rest/v1/rpc/settle_business_request', () => { throw new TypeError('Failed to fetch'); });
    await press(getButton(t('check')));
    await waitFor(() => expect(screenText()).toContain(t('error.network')), 8_000);
    expect(screenText()).toContain(t('unanswered'));
  });

  it('one that another tab closed says so, and the next confirmation is another request', async () => {
    await withoutAnswer('never arrives');
    closed.add(bookings()[0]!.p_request_key as string);
    booking = 'ok';
    await press(getButton(t('check')));
    await waitFor(() => expect(screenText()).toContain(t('error.request_closed')), 8_000);
    await priced();
    await press(confirmButton());
    await inProgress();
    expect(booked.size).toBe(1);
  });

  it('a second try that is refused shows the one that was booked', async () => {
    await withoutAnswer('lost');
    backend.onPath('/rest/v1/rpc/book_business_delivery', () => json({ code: 'P0001', message: 'x', details: 'business_request_changed', hint: null }, { status: 400 }));
    await press(getButton(t('check')));
    await inProgress();
    expect(booked.size).toBe(1);
  });

  /** The copy of the first request, that was on its way all this time. */
  const lateCopy = () => businessDeliveryService.book(bookings()[0]!.p_request_key as string, 'quote-1', { pickupId: pickups[0]!.id } as never);
  const otherRide = (status = 'searching') => ({
    id: uuid(7_600), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status, estimated_fare_cup: 900, final_fare_cup: null,
    pickup_address: 'Calle 1', dropoff_address: 'Calle 2', created_at: new Date().toISOString(),
  });
  const searching = tr('active_ride_banner.status_searching', { ns: 'web' });
  const noAnswers = () => backend.onPath('/rest/v1/rpc/settle_business_request', () => { throw new TypeError('Failed to fetch'); });

  it('a shipment of another tab is not the one without an answer: the server closes that one, and what was written comes back', async () => {
    await withoutAnswer('never arrives');
    await cleanupScreens();
    rides = [otherRide()];
    await open(searching);
    const key = bookings()[0]!.p_request_key;
    await waitFor(() => expect(closings()).toEqual([{ p_account_id: AZUL.id, p_request_key: key }]), 8_000);
    await flush();
    expect(JSON.stringify(sessionStorage)).toContain(ROSA.name);
    rides[0]!.status = 'completed';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(queryAllButtons(t('another'))).toHaveLength(1), 8_000);
    booking = 'ok';
    await expect(lateCopy()).rejects.toMatchObject({ code: 'BUSINESS_REQUEST_CLOSED' });
    expect(booked.size).toBe(0);
    await press(getButton(t('another')));
    await waitFor(() => expect(screenText()).toContain(t('error.request_closed')), 8_000);
    expect(screenText()).toContain(ROSA.name);
    // It is in the form now, and nowhere else.
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
    await priced();
    await press(confirmButton());
    await inProgress();
    expect(booked.size).toBe(1);
    expect([...booked.keys()]).not.toContain(key);
  });

  it('without an answer about it, its key and its data stay, and it is asked about again', async () => {
    await withoutAnswer('never arrives');
    await cleanupScreens();
    rides = [otherRide()];
    noAnswers();
    await open(searching);
    await waitFor(() => expect(closings()).toHaveLength(1), 8_000);
    await flush();
    const key = bookings()[0]!.p_request_key as string;
    expect(JSON.stringify(sessionStorage)).toContain(key);
    expect(JSON.stringify(sessionStorage)).not.toContain('closed');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(closings()).toHaveLength(2), 8_000);
    rides[0]!.status = 'completed';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(queryAllButtons(t('another'))).toHaveLength(1), 8_000);
    await press(getButton(t('another')));
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    expect(JSON.stringify(sessionStorage)).toContain(key);
  });

  const comesBack = async () => {
    await withoutAnswer('never arrives');
    await act(async () => { await backend.signIn(LUIS); });
    await waitFor(() => expect(screenText()).toContain(t('step_parcel')), 8_000);
    // Of a customer of the shop nothing stays; the key of the request does.
    const left = JSON.stringify(sessionStorage);
    for (const secret of [ROSA.name, CAPITOLIO.place_name]) expect(left).not.toContain(secret);
    expect(left).toContain(bookings()[0]!.p_request_key as string);
    expect(closings()).toEqual([]);
  };

  it('the key that another account found is settled when its person comes back, before there can be another', async () => {
    await comesBack();
    await act(async () => { await backend.signIn(ANA); });
    await waitFor(() => expect(screenText()).toContain(t('step_parcel')), 8_000);
    expect(closings()).toEqual([{ p_account_id: AZUL.id, p_request_key: bookings()[0]!.p_request_key }]);
    booking = 'ok';
    await expect(lateCopy()).rejects.toMatchObject({ code: 'BUSINESS_REQUEST_CLOSED' });
    expect(JSON.stringify(sessionStorage)).not.toContain(bookings()[0]!.p_request_key as string);
  });

  it('while nobody knows of that one, there is no form, and it can be asked again', async () => {
    await comesBack();
    const settles = { result: 'closed' };
    noAnswers();
    await act(async () => { await backend.signIn(ANA); });
    await waitFor(() => expect(screenText()).toContain(t('parked_text')), 8_000);
    expect(screenText()).not.toContain(t('step_parcel'));
    expect(JSON.stringify(sessionStorage)).toContain(bookings()[0]!.p_request_key as string);
    backend.onPath('/rest/v1/rpc/settle_business_request', () => json(settles));
    await press(getButton(t('check')));
    await waitFor(() => expect(screenText()).toContain(t('step_parcel')), 8_000);
  });

  it('with the storage blocked, a shipment of another tab does not take the key away either', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await withoutAnswer('never arrives');
    rides = [otherRide()];
    noAnswers();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain(searching), 8_000);
    await waitFor(() => expect(closings().length).toBeGreaterThan(0), 8_000);
    rides[0]!.status = 'completed';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(queryAllButtons(t('another'))).toHaveLength(1), 8_000);
    await press(getButton(t('another')));
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    backend.onPath('/rest/v1/rpc/settle_business_request', () => json({ result: 'closed' }));
    await press(getButton(t('leave')));
    await priced();
    blocked.mockRestore();
  });

  it('another request never takes the place of one without an answer: that one leaves its key', async () => {
    await withoutAnswer('never arrives');
    const first = keptRequest(ANA.id)!;
    keepRequest({ ...first, key: uuid(8_001) });
    expect(parkedRequest(ANA.id)).toEqual({ userId: ANA.id, businessId: AZUL.id, key: first.key });
    keptRequest(LUIS.id);
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
    await cleanupScreens();
    await open();
    expect(new Set(closings().map((one) => one.p_request_key))).toEqual(new Set([first.key, uuid(8_001)]));
    expect(parkedRequest(ANA.id)).toBeNull();
  });

  it('only an answer about a key erases it: nothing else calls forgetRequest', () => {
    const calls = (readdirSync('src', { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
      .flatMap((file) => [...readFileSync(`src/${file}`, 'utf8').matchAll(/forgetRequest\(.*/g)].map((hit) => `${basename(file)}: ${hit[0]}`));
    expect(calls.sort()).toEqual([
      'NewShipment.tsx: forgetRequest(request.key);',  // booked
      'NewShipment.tsx: forgetRequest(request.key);',  // refused the only time it was sent
      'NewShipment.tsx: forgetRequest(settledKey);',  // closed by the server before
      'shipmentRequest.ts: forgetRequest(key);',  // settle()
      'shipmentRequest.ts: forgetRequest(key: string): void {',
    ]);
  });

  /** They were taken out of Taller Azul, and work in Floristería Sur: the server shows them nothing of the first. */
  const leavesAzul = () => {
    businesses = [FLOR];
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    backend.onPath('/rest/v1/rpc/get_business_shipment', () => json({ code: 'P0001', message: 'Frase del servidor.', details: 'business_shipment_not_found', hint: null }, { status: 400 }));
  };
  const comesBackToTheTab = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

  it('one that was booked and canceled in a business they left is over for them, and the page goes on with the other one', async () => {
    businesses = [AZUL, FLOR];
    booking = 'lost';
    await open(t('select_business'));
    await selectOption(document.getElementById('shipment-business') as HTMLSelectElement, AZUL.id);
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    rides[0]!.status = 'canceled';
    leavesAzul();
    await comesBackToTheTab();
    await flush();
    const key = bookings()[0]!.p_request_key as string;
    // Not settled yet: its key stays.
    expect(JSON.stringify(sessionStorage)).toContain(key);
    await press(getButton(t('leave')));
    await waitFor(() => expect(screenText()).toContain(t('gone')), 8_000);
    expect(screenText()).not.toContain(t('status_error'));
    expect(JSON.stringify(sessionStorage)).not.toContain(key);
    await press(getButton(t('gone_back')));
    await waitFor(() => expect(screenText()).toContain(t('step_parcel')), 8_000);
    expect(screenText()).toContain(FLOR.name);
    expect(field('recipient').value).toBe('');
    expect(closings()).toHaveLength(1);
    expect(bookings()).toHaveLength(1);
  });

  it('one they were following goes too when they are taken out, and nothing says that it is the connection', async () => {
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await inProgress();
    leavesAzul();
    await comesBackToTheTab();
    await waitFor(() => expect(screenText()).toContain(t('gone')), 8_000);
    await press(getButton(t('gone_back')));
    await waitFor(() => expect(screenText()).toContain(t('step_parcel')), 8_000);
    expect(screenText()).toContain(FLOR.name);
  });

  it('one that could not be read is still that: no row without a refusal says nothing', async () => {
    await open();
    await toPrice();
    await priced();
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    backend.onPath('/rest/v1/rpc/get_business_shipment', () => { throw new TypeError('Failed to fetch'); });
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('status_error')), 8_000);
    expect(screenText()).not.toContain(t('gone'));
  });

  it('stays on the page for somebody who left the business meanwhile', async () => {
    booking = 'never arrives';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    businesses = [];
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(screenText()).toContain(t('unanswered'));
  });

  it.each(['searching', 'completed', 'canceled'])('leaving finds the one that was booked after all: %s', async (status) => {
    booking = 'lost';
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('unanswered')), 8_000);
    rides[0]!.status = status;
    await press(getButton(t('leave')));
    if (status === 'searching') await inProgress();
    else await waitFor(() => expect(screenText()).toContain(t(status === 'completed' ? 'delivered' : 'canceled')), 8_000);
    expect(booked.size).toBe(1);
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
  });
});

describe('a price that is over', { timeout: 30_000 }, () => {
  it('cannot be confirmed: a new one is asked for and confirmed again', async () => {
    await open();
    await toPrice();
    await priced();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 10 * 60_000 + 1 });
    fare = 1_500;
    // The page was not drawn since: the press itself looks at the time.
    await press(confirmButton());
    expect(bookings()).toEqual([]);
    expect(screenText()).toContain(t('price_over'));
    expect(isDisabled(confirmButton())).toBe(true);
    await press(getButton(t('new_price')));
    await priced(1_500);
    expect(bookings()).toEqual([]);
    await press(confirmButton());
    await inProgress();
    expect(bookings()).toEqual([expect.objectContaining({ p_quote_id: 'quote-2' })]);
  });

  it('does not go by the hour of the server, that a browser cannot read', async () => {
    // expires_at is of 2020 in the answer of this server.
    await open();
    await toPrice();
    await priced();
    expect(screenText()).toContain(t('price_left', { min: 10 }));
  });

  it('when the server says so, the new price is there and waits for another press', async () => {
    booking = { details: 'business_quote_expired' };
    await open();
    await toPrice();
    await priced();
    fare = 1_700;
    await press(confirmButton());
    await priced(1_700);
    expect(screenText()).toContain(t('error.expired'));
    expect(bookings()).toHaveLength(1);
    booking = 'ok';
    await press(confirmButton());
    await inProgress();
    const [first, second] = bookings();
    expect(second).toMatchObject({ p_quote_id: 'quote-2' });
    expect(second!.p_request_key).not.toBe(first!.p_request_key);
  });
});

describe('what the server refuses', { timeout: 30_000 }, () => {
  it.each([
    ['business_insufficient_funds', undefined, 'error.funds'],
    ['business_parcel_does_not_fit', undefined, 'error.does_not_fit'],
    ['corporate_over_ride_cap', undefined, 'error.ride_cap'],
    ['business_requester_busy', 'personal', 'error.personal_ride'],
    ['fx_unavailable', undefined, 'error.later'],
    ['something_new', undefined, 'error.generic'],
  ])('%s %s', async (details, hint, textKey) => {
    booking = { details, hint };
    await open();
    await toPrice();
    await priced();
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t(textKey)), 8_000);
    expect(screenText()).not.toContain('Frase del servidor.');
    expect(JSON.stringify(sessionStorage)).not.toContain(ROSA.name);
  });

  it('another shipment in progress, asked from another place, is the one on the page', async () => {
    await open();
    await toPrice();
    await priced();
    booking = { details: 'business_requester_busy', hint: 'shipment' };
    rides = [{ id: uuid(7_600), customer_id: ANA.id, corporate_account_id: AZUL.id, ride_mode: 'cargo', status: 'searching', estimated_fare_cup: 900, final_fare_cup: null, pickup_address: 'Calle 1', dropoff_address: 'Calle 2', created_at: new Date().toISOString() }];
    await press(confirmButton());
    await inProgress();
    expect(document.querySelector(`a[href="/track/${uuid(7_600)}"]`)).not.toBeNull();
  });

  it('without funds there is nothing to confirm', async () => {
    funds = false;
    await open();
    await toPrice();
    await waitFor(() => expect(screenText()).toContain(t('error.funds')), 8_000);
    expect(isDisabled(confirmButton())).toBe(true);
    // Whoever manages it added some.
    funds = true;
    await press(getButton(t('ask_again')));
    await priced();
    expect(isDisabled(confirmButton())).toBe(false);
  });

  it('a price that could not be worked out can be asked again', async () => {
    quoteRefusal = { status: 503, error: 'route_unavailable' };
    await open();
    await toPrice();
    await waitFor(() => expect(screenText()).toContain(t('error.route')), 8_000);
    quoteRefusal = null;
    await press(getButton(t('ask_again')));
    await priced();
  });

  it('a permission that was taken away closes the form', async () => {
    await open();
    await toPrice();
    await priced();
    businesses = [{ ...AZUL, can_book: false }];
    booking = { details: 'business_booking_not_allowed' };
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(t('cannot_permission')), 8_000);
    expect(screenText()).not.toContain(ROSA.name);
  });
});

describe('who can use it', { timeout: 30_000 }, () => {
  it('without a session, to the login and back', async () => {
    await backend.client.auth.signOut();
    window.history.replaceState(null, '', '/negocios');
    await renderScreen(BusinessShipmentsPage);
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/login?return=/negocios'), 8_000);
  });

  it('somebody without a business of the pilot finds no form and no word about it', async () => {
    businesses = [];
    await open(t('none'));
    expect(screenText()).not.toMatch(/negocio|piloto/i);
    expect(document.querySelector('form')).toBeNull();
  });

  it('who was invited to a business answers here, and then the page is the one of that business', async () => {
    businesses = [];
    let waiting = [{ id: uuid(5_001), business_name: AZUL.name, invited_by: 'Luis P.', role: 'employee', expires_at: '2027-01-09T15:00:00Z' }];
    backend.onPath('/rest/v1/rpc/get_my_business_invitations', () => json(waiting));
    backend.onPath('/rest/v1/rpc/answer_business_invitation', () => { waiting = []; businesses = [{ ...AZUL, can_book: false }]; return json({ status: 'accepted' }); });
    await open(tr('business_people.mine_from', { ns: 'web', name: 'Luis P.', business: AZUL.name }));
    expect(screenText()).not.toContain(t('none'));
    await press(getButton(tr('business_people.accept_label', { ns: 'web', business: AZUL.name })));
    await waitFor(() => expect(queryAllButtons(tr('business_shipments.list', { ns: 'web' }))).toHaveLength(1), 8_000);
    expect(screenText()).toContain(AZUL.name);
  });

  it.each([
    ['without the permission', { ...AZUL, can_book: false }, 'cannot_permission'],
    ['of a business on hold', { ...AZUL, status: 'suspended' }, 'cannot_stopped'],
  ])('somebody %s reads why', async (_case, business, textKey) => {
    businesses = [business];
    await open(t(textKey));
    expect(document.querySelector('form')).toBeNull();
  });

  it('a read that failed is not "you have no business"', async () => {
    backend.onPath('/rest/v1/rpc/get_my_businesses', () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 }));
    await open(tr('ui.error_state.title', { ns: 'common' }));
    expect(screenText()).not.toContain(t('none'));
  });

  it('a business without places says who adds them', async () => {
    pickups = [];
    await open(t('no_places_employee'));
    expect(document.querySelector('a[href="/profile/corporate"]')).not.toBeNull();
  });
});
