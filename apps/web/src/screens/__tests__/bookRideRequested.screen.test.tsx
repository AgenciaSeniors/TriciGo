// ============================================================
// /book sends ride_requested the way the passenger app does (TG-16,
// apps/client/src/hooks/useRide.ts):
// - A delivery is counted as a delivery: service_type is 'mensajeria', not the
//   vehicle that carries it (the ride row keeps the vehicle).
// - It is sent once the ride is booked, its delivery details included (one call
//   since TG-117, two requests on a database without it). When the details are
//   refused or not saved, nothing is counted: the app skips its event too.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));
vi.mock('@tricigo/utils/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/utils/analytics')>()),
  trackEvent: analytics.trackEvent,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(window.location.search),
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

// The whole /book page, over several requests: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 10_000;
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

/** The ride_requested events the page sent. */
function rideRequested(): Record<string, unknown>[] {
  return analytics.trackEvent.mock.calls
    .filter(([name]) => name === 'ride_requested')
    .map(([, props]) => props as Record<string, unknown>);
}

/** /book?service=<service>, with a trip restored from the draft so there is a price. */
function openBook(service: string) {
  window.history.replaceState({}, '', `/book?service=${service}`);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
}

beforeEach(async () => {
  analytics.trackEvent.mockReset();
  navigation.router.push.mockReset();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
    json(['moto', 'triciclo', 'auto', 'confort'].map(capsRow)),
  );
  // A delivery is booked in one call (create_ride_with_delivery, 00733).
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
    const { p_ride } = req.body as { p_ride: Record<string, unknown> };
    return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
  });
  backend.onPath('/rest/v1/rpc/cancel_ride', () =>
    json({ success: true, status: 'canceled', rating_penalized: false, is_grace: true, cancel_count_24h: 0 }),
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
  await backend.signIn(RIDER);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
});

/** The "Solicitar" button, once the page has a price for the trip. */
async function requestButton() {
  await renderScreen(BookPage);
  return waitFor(() => {
    const button = getButton('Solicitar viaje ahora');
    expect(isDisabled(button)).toBe(false);
    return button;
  }, WAIT_MS);
}

/** A database without 00733: the page saves the ride and its details in two requests. */
function withoutTheOneCall() {
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () =>
    json({ code: 'PGRST202', message: 'Could not find the function public.create_ride_with_delivery', details: null, hint: null }, { status: 404 }),
  );
}

/** A moto delivery with its form filled in, requested. */
async function requestMotoDelivery() {
  openBook('mensajeria');
  const request = await requestButton();
  await typeInto(getField('¿Qué envías?'), 'Una caja de zapatos');
  await typeInto(getField('Nombre completo'), 'Ana Pérez');
  await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '52223344');
  await press(request);
}

describe('web /book, ride_requested', () => {
  it('a delivery is sent once, as mensajeria, and the ride keeps its vehicle', async () => {
    await requestMotoDelivery();
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), WAIT_MS);

    const calls = posts('/rest/v1/rpc/create_ride_with_delivery');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ p_ride: { service_type: 'moto_standard' } });
    expect(rideRequested()).toEqual([
      { ride_id: RIDE_ID, service_type: 'mensajeria', payment_method: 'cash', has_promo: false },
    ]);
  });

  it('a delivery whose details the server refuses is not counted', async () => {
    const sentence = 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.';
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () =>
      json({ code: '22P02', message: sentence, details: 'delivery_details_invalid', hint: 'invalid input' }, { status: 400 }),
    );
    await requestMotoDelivery();
    await waitFor(() => expect(screenText()).toContain(sentence), WAIT_MS);
    expect(navigation.router.push).not.toHaveBeenCalled();
    expect(rideRequested()).toEqual([]);
  });

  it('in two requests, a delivery is also sent once, as mensajeria', async () => {
    withoutTheOneCall();
    await requestMotoDelivery();
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), WAIT_MS);

    expect((posts('/rest/v1/rides')[0]!.body as Record<string, unknown>).service_type).toBe('moto_standard');
    expect(rideRequested()).toEqual([
      { ride_id: RIDE_ID, service_type: 'mensajeria', payment_method: 'cash', has_promo: false },
    ]);
  });

  it('in two requests, a delivery whose details were not saved is canceled and not counted', async () => {
    withoutTheOneCall();
    backend.onPath('/rest/v1/delivery_details', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      return json({ code: '23514', message: 'new row violates check constraint', details: null, hint: null }, { status: 400 });
    });
    await requestMotoDelivery();
    // The page's own text (defaultValue): the web locale has no entry for it.
    await waitFor(() => expect(screenText()).toContain('No se pudieron guardar los detalles del envío. Intenta de nuevo.'), WAIT_MS);

    expect(posts('/rest/v1/rides')).toHaveLength(1);
    const canceled = posts('/rest/v1/rpc/cancel_ride');
    expect(canceled).toHaveLength(1);
    expect(canceled[0]!.body).toMatchObject({ p_ride_id: RIDE_ID, p_reason: 'delivery_details_failed' });
    expect(navigation.router.push).not.toHaveBeenCalled();
    expect(rideRequested()).toEqual([]);
  });

  it('a passenger ride is sent once, with its service', async () => {
    openBook('moto_standard');
    await press(await requestButton());
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), WAIT_MS);

    expect(posts('/rest/v1/delivery_details')).toHaveLength(0);
    expect(rideRequested()).toEqual([
      { ride_id: RIDE_ID, service_type: 'moto_standard', payment_method: 'cash', has_promo: false },
    ]);
  });
});
