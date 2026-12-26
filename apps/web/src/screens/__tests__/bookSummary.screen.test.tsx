// ============================================================
// Web /book (TG-131): the stops reach the map and the route, the minutes say
// what they are, the fare summary adds up, a delivery error shows by its field,
// and what the news and a promo link bring is said on the page.
//
// The real page, services and estimate against a fake backend. The map is a
// stub that records what the page gives it.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { typeInto, getButton, getByText, getField, isDisabled, press, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { fareLinesOnScreen } from '@tricigo/screen-test/fare-backend';
import { tr } from '@tricigo/screen-test/i18n';

const h = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  map: { props: null as Record<string, unknown> | null },
  stop: { place_name: 'Plaza de la Revolución', address: 'Paseo y Rancho Boyeros', latitude: 23.1247, longitude: -82.3865 },
  directRoute: vi.fn(),
  stopsRoute: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({
  default: () => (props: Record<string, unknown>) => { h.map.props = props; return null; },
}));
// A stop is picked in the address search; here one button picks it.
vi.mock('@/components/AddressAutocomplete', () => ({
  AddressAutocomplete: ({ label, onSelect }: { label: string; onSelect: (r: unknown) => void }) => (
    <button type="button" onClick={() => onSelect(h.stop)}>{`elegir ${label}`}</button>
  ),
}));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: h.directRoute,
  fetchMultiStopRoute: h.stopsRoute,
  fetchETAsToPickup: async (origins: unknown[]) => origins.map(() => ({ duration_s: 240, distance_m: 900 })),
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
const PROMO_ID = '33333333-3333-4333-8333-333333333333';
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import { usePartnerDiscount } from '@tricigo/api/hooks/usePartnerDiscount';
import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 30_000 });
const WAIT = 15_000;
const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });

const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
  per_minute_rate_cup: 10, min_fare_cup: 2000, max_passengers: 4,
};
const DRAFT = {
  pickup: { label: 'Capitolio', address: 'Prado e/ Dragones y San José', latitude: 23.1352, longitude: -82.3597 },
  dropoff: { label: 'Hotel Nacional', address: 'Calle O e/ 19 y 21', latitude: 23.1436, longitude: -82.3815 },
};

let backend: FakeSupabase;

beforeEach(async () => {
  h.map.props = null;
  h.directRoute.mockResolvedValue({ coordinates: [[23.1352, -82.3597], [23.1436, -82.3815]], distance_m: 3400, duration_s: 900 });
  h.stopsRoute.mockResolvedValue({ coordinates: [[23.1352, -82.3597], [23.1247, -82.3865], [23.1436, -82.3815]], distance_m: 6100, duration_s: 1500 });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 500, is_current: true }]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = ['triciclo_basico', 'moto_standard'].find((s) => req.path.includes(`slug=eq.${s}`));
    return restRowsResponse(req, slug ? [{ ...CONFIG, slug }] : []);
  });
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ owner: RIDER.id, ...DRAFT }));
  localStorage.setItem('tricigo_payment_method', 'cash');
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
});

/** The page with a price, ready to request. */
async function pricedPage() {
  await renderScreen(BookPage);
  return waitFor(() => {
    const button = getRequestButton();
    expect(isDisabled(button)).toBe(false);
    return button;
  }, WAIT);
}

describe('web /book, the stops', () => {
  it('a stop goes to the map and the route passes through it', async () => {
    await pricedPage();
    await waitFor(() => expect(screenText()).toContain(web('book.route_distance', { distance: '3.4' })));
    expect(h.map.props!.waypoints).toEqual([]);

    await press(getButton(/Agregar parada/));
    await press(getButton('elegir Parada'));

    await waitFor(() => expect(screenText()).toContain(web('book.route_distance', { distance: '6.1' })), WAIT);
    expect(h.map.props!.waypoints).toMatchObject([{ latitude: 23.1247, longitude: -82.3865 }]);
    expect(h.map.props!.routeCoords).toHaveLength(3);

    // Removing it goes back to the direct route.
    await press(getButton('Eliminar parada 1'));
    await waitFor(() => expect(screenText()).toContain(web('book.route_distance', { distance: '3.4' })), WAIT);
    expect(h.map.props!.waypoints).toEqual([]);
  });

  // Review of #2128, fourth round, R2: a trip priced without its stop said to check the connection.
  describe('a stop across the bay whose price does not come', () => {
    const trip = { ...h.stop };
    beforeEach(() => { Object.assign(h.stop, { place_name: 'El Morro', address: 'Habana del Este', latitude: 23.15072, longitude: -82.35621 }); });
    afterEach(() => { Object.assign(h.stop, trip); });
    const STOP = tr('errors.stops_price_unavailable', { ns: 'common' });
    const NETWORK = web('book.error_estimate');

    it('says so, and goes away with the price', async () => {
      let down = true;
      backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => (down ? json({ message: 'boom' }, { status: 400 }) : json(500)));
      await pricedPage();
      await press(getButton(/Agregar parada/));
      await press(getButton('elegir Parada'));
      await waitFor(() => expect(screenText()).toContain(STOP), WAIT);
      expect(screenText()).not.toContain(NETWORK);
      down = false;
      await press(getButton('Reintentar'));
      await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT);
      expect(screenText()).not.toContain(STOP);
    });

    it('another failure keeps the general notice', async () => {
      await pricedPage();
      backend.onPath('/rest/v1/', () => json({ message: 'boom' }, { status: 400 }));
      backend.onPath('/rest/v1/service_type_configs', () => json({ message: 'boom' }, { status: 400 }));
      await press(getButton(/Agregar parada/));
      await press(getButton('elegir Parada'));
      await waitFor(() => expect(screenText()).toContain(NETWORK), WAIT);
      expect(screenText()).not.toContain(STOP);
    });
  });
});

it('with a code, a stop that got dearer is confirmed again: the button had said another total', async () => {
  let stop = 1000;
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(stop));
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => json({
    valid: true, promotion_id: 'a1b2c3d4-1111-4111-8111-111111111111', code: 'DIEZ',
    discount_amount: Math.round((req.body as { p_fare_amount: number }).p_fare_amount / 10),
  }));
  const booked = () => backend.requests.filter((r) => r.method === 'POST' && (r.path.startsWith('/rest/v1/rides') || r.path.includes('/rpc/create_ride')));
  await pricedPage();
  await press(getButton(/Agregar parada/));
  await press(getButton('elegir Parada'));
  await waitFor(() => expect(getRequestButton().textContent).toContain('3,000 CUP'), WAIT);
  await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
  await press(getButton('Aplicar'));
  await waitFor(() => expect(getRequestButton().textContent).toContain('2,800 CUP'), WAIT);
  // Less than 5 % more, and the part the code counts on is the same.
  stop = 1100;
  await press(getRequestButton());
  await waitFor(() => expect(screenText()).toContain(web('book.price_updated_discount')), WAIT);
  expect(booked()).toHaveLength(0);
  await waitFor(() => expect(getRequestButton().textContent).toContain('2,900 CUP'), WAIT);
});

describe('web /book, the fare summary', () => {
  it('shows one price, its dollars and how long the trip takes', async () => {
    await pricedPage();
    const card = document.querySelector('.booking-estimate-card')!.textContent!;
    expect(card).toContain('2,000 CUP');
    // One row right under the price: how far, how long and its dollars.
    expect(document.querySelector('.booking-fare-details')!.textContent).toMatch(/^3\.4 km · ~\d+ min · ~\$4\.00$/);
    expect(card).not.toContain('≈');
    expect(card).not.toContain('/km');
    // The only minutes of the route box were a car's, different from these.
    expect(screenText()).not.toContain('por carretera');
  });

  it('with a code, the rows add up and the dollars are of the final price', async () => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', () =>
      json({ valid: true, promotion_id: PROMO_ID, promotion: { id: PROMO_ID, code: 'BIENVENIDA' }, discount_amount: 500, discountAmount: 500 }));
    window.history.replaceState({}, '', '/book?promo=BIENVENIDA');
    await pricedPage();
    expect(screenText()).toContain(web('book.promo_ready', { code: 'BIENVENIDA' }));

    await press(getButton('Aplicar'));
    await waitFor(() => expect(fareLinesOnScreen()).toHaveLength(2));
    const card = document.querySelector('.booking-estimate-card')!.textContent!;
    expect(fareLinesOnScreen()).toEqual([
      [tr('fare_detail.trip', { ns: 'common' }), '2,000 CUP'],
      [`${tr('fare_detail.discount', { ns: 'common' })} (BIENVENIDA)`, '-500 CUP'],
    ]);
    expect(card).toContain('1,500 CUP');
    expect(card).toContain(' · ~$3.00');
    expect(screenText()).not.toContain(web('book.promo_ready', { code: 'BIENVENIDA' }));
  });
});

describe('web /book, half from the wallet and a code', () => {
  it('splits the price that is left after the discount', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 5000, held_balance: 0 }]));
    backend.onPath('/rest/v1/rpc/validate_promo_code', () =>
      json({ valid: true, promotion_id: PROMO_ID, promotion: { id: PROMO_ID, code: 'QUINIENTOS' }, discount_amount: 500, discountAmount: 500 }));
    window.history.replaceState({}, '', '/book?promo=QUINIENTOS');
    await pricedPage();
    await press(getButton('Aplicar'));
    await waitFor(() => expect(fareLinesOnScreen()).toHaveLength(2));
    await press(getButton(web('track.paid_mixed_label')));
    // 1,500 CUP to pay: half and half of that, not of 2,000.
    await waitFor(() => expect(screenText()).toContain(web('book.mixed_breakdown', { wallet: '750 CUP', cash: '750 CUP', total: '1,500 CUP' })));
  });
});

describe('web /book, the promo code field', () => {
  it('gives way to its button, and goes above it with enlarged text (TG-17)', async () => {
    await renderScreen(BookPage);
    const field = getField(tr('book.promo_question', { ns: 'web' }));
    // jsdom has no layout; the widths were measured in Chrome (see the PR). The rules are read from the sheet.
    const css = readFileSync(join(__dirname, '../../app/book/book.css'), 'utf8');
    const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split('}')[0] ?? '';
    expect(field.classList.contains('input-base')).toBe(true);
    expect(field.parentElement!.classList.contains('book-promo')).toBe(true);
    expect(rule('.book-promo')).toContain('flex-wrap: wrap;');
    expect(rule('.book-promo .input-base')).toMatch(/flex: 1 1 9rem;[\s\S]*min-width: 0;/);
  });
});

// 00559: the server takes the discount off by itself; the quote was higher than the charge (TG-36).
describe('web /book, a partner place at the destination', () => {
  const partner = (body: unknown) => backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () => json(body));

  it('takes its discount off and names it, and the larger one wins over a code', async () => {
    partner({ found: true, place_name: 'Paladar La Prueba', discount_cup: 300 });
    backend.onPath('/rest/v1/rpc/validate_promo_code', () =>
      json({ valid: true, promotion_id: PROMO_ID, promotion: { id: PROMO_ID, code: 'CIEN' }, discount_amount: 100, discountAmount: 100 }));
    window.history.replaceState({}, '', '/book?promo=CIEN');
    await pricedPage();
    const lines = [
      [tr('fare_detail.trip', { ns: 'common' }), '2,000 CUP'],
      [`${tr('fare_detail.discount', { ns: 'common' })} (Paladar La Prueba)`, '-300 CUP'],
    ];
    await waitFor(() => expect(fareLinesOnScreen()).toEqual(lines));
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Quitar'));
    expect(fareLinesOnScreen()).toEqual(lines);
    expect(document.querySelector('.booking-estimate-card')!.textContent).toContain('1,700 CUP');
    // The code would be used up for nothing: its field says which discount counts, not «Descuento aplicado».
    const said = document.getElementById('book-promo-result')!.textContent;
    expect(said).toBe(web('book.promo_beaten', { place: 'Paladar La Prueba', amount: '300 CUP' }));
  });

  // A button with the price, that renews the quote at the same fare.
  const Quoted = () => {
    const [quote, setQuote] = useState({ fare: 1000 });
    const place = usePartnerDiscount(DRAFT.dropoff, quote.fare, 'passenger', quote);
    return <button type="button" onClick={() => setQuote({ fare: 1000 })}>{`Pagas ${quote.fare - (place?.discount_cup ?? 0)}`}</button>;
  };

  // Codex R1-01: with the first quote's answer still up, a button said 800 for a ride charged 1,000.
  it('counts only for the quote it was asked for: a new one at the same price says the whole fare until its answer', async () => {
    partner({ found: true, place_name: 'Paladar La Prueba', discount_cup: 200 });
    await renderScreen(Quoted);
    const button = await waitFor(() => getButton('Pagas 800'));

    let answer!: (response: Response) => void;
    const asked = vi.fn();
    backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () => {
      asked();
      return new Promise<Response>((resolve) => { answer = resolve; });
    });
    await press(button);
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    expect(screenText()).toBe('Pagas 1000');

    // The place is no longer a partner.
    await act(async () => { answer(json({ found: false })); });
    expect(screenText()).toBe('Pagas 1000');
  });

  it('comes back with the answer for the new quote', async () => {
    partner({ found: true, place_name: 'Paladar La Prueba', discount_cup: 200 });
    await renderScreen(Quoted);
    const button = await waitFor(() => getButton('Pagas 800'));
    partner({ found: true, place_name: 'Paladar La Prueba', discount_cup: 150 });
    await press(button);
    await waitFor(() => expect(screenText()).toBe('Pagas 850'));
 });
});

describe('web /book, the minutes of each vehicle', () => {
  it('says the driver arrives in those minutes', async () => {
    backend.onPath('/rest/v1/rpc/find_nearby_vehicles', () =>
      json([{ driver_profile_id: 'd1', vehicle_type: 'triciclo', latitude: 23.136, longitude: -82.36, heading: 0, distance_m: 100 }]));
    await pricedPage();
    await waitFor(() => expect(screenText()).toMatch(/Llega en ~\d+ min/), WAIT);
  });
});

describe('web /book, a delivery', () => {
  beforeEach(() => window.history.replaceState({}, '', '/book?service=mensajeria'));

  it('shows the error by its field, marks it and takes the rider there', async () => {
    const request = await pricedPage();
    await press(request);
    const message = web('book.delivery_description_required');
    const field = getField('¿Qué envías?');
    // Once: next to the field, not also by the button.
    expect(queryAllByText(message)).toHaveLength(1);
    expect(field.parentElement!.textContent).toContain(message);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
  });

  it('says so when it could not check which vehicles carry the package', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    await pricedPage();
    await waitFor(() => expect(screenText()).toContain(web('book.delivery_caps_unknown')));
  });
});

describe('web /book, the news', () => {
  it('"Enviar paquete" selects the delivery, and a plain "Pedir viaje" is not a button', async () => {
    const base = { body_es: null, image_url: null, is_active: true };
    backend.onPath('/rest/v1/home_announcements', (req) => restRowsResponse(req, [
      { ...base, id: 'a1', title_es: 'Manda lo que quieras', cta_label_es: 'Enviar paquete', cta_url: '/(tabs)?service=mensajeria' },
      { ...base, id: 'a2', title_es: 'Muévete', cta_label_es: 'Pedir viaje', cta_url: '/(tabs)' },
    ]));
    window.scrollTo = vi.fn() as never;
    await pricedPage();
    await waitFor(() => getByText('Manda lo que quieras'));
    expect(screenText()).not.toContain('Pedir viaje');
    expect(document.getElementById('delivery-description')).toBeNull();
    await press(getByText(/Enviar paquete/));
    expect(document.getElementById('delivery-description')).not.toBeNull();
    expect(h.router.push).not.toHaveBeenCalled();
  });
});

describe('TG-129 explicit service and restored route', () => {
  it.each([
    ['mensajeria', false, 'mensajeria'],
    ['moto_standard', true, 'moto_standard'],
    ['', true, 'moto_standard'],
    ['unknown', true, 'moto_standard'],
    ['mensajeria', true, 'mensajeria'],
    ['auto_standard', true, 'auto_standard'],
    ['triciclo_basico', true, 'triciclo_basico'],
  ] as const)('service=%s, saved moto=%s, expect %s', async (service, moto, expected) => {
    window.history.replaceState({}, '', service ? '/book?service=' + service : '/book');
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      ...DRAFT, serviceType: moto ? 'moto_standard' : undefined,
    }));
    await renderScreen(BookPage);
    await waitFor(() => {
      expect(h.map.props?.pickup).toMatchObject({ latitude: DRAFT.pickup.latitude });
      expect(h.map.props?.dropoff).toMatchObject({ latitude: DRAFT.dropoff.latitude });
    });
    expect(sessionStorage.getItem('tricigo_book_draft')).toBeNull();
    if (expected === 'mensajeria') expect.soft(() => getField('¿Qué envías?')).not.toThrow();
    expect(h.map.props?.selectedServiceType).toBe(expected);
  });
});
