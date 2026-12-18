// ============================================================
// TG-126 review round 1: the booking page keeps what the rider chose.
//
// B03 the destination search uses the booking origin when there is no map,
// B07 a late GPS answer never replaces a confirmed pickup, B08 a fix outside
// Cuba never becomes a pickup in production, B09 editing an endpoint drops
// its point, B10 the ride carries the chosen names and their streets, B12 a
// saved place gives its details to the note of its endpoint only.
// Everything goes through the fake backend over HTTP.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { clearPoiCaches, pickedLabel } from '@tricigo/utils';
import { rideService, walletService } from '@tricigo/api';
import { tr } from '@tricigo/screen-test/i18n';

const gl = vi.hoisted(() => ({
  supported: vi.fn(),
  initialize: vi.fn(),
  addControl: vi.fn(),
  remove: vi.fn(),
  handlers: new Map<string, (event: { error: Error }) => void>(),
  // TG-126: a map that works. Every listener of an event, and the camera.
  listeners: new Map<string, Array<(event?: unknown) => void>>(),
  center: { lng: 0, lat: 0 },
  moving: false,
  flyTo: vi.fn(),
}));
const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', async () => {
  const { default: BookingMap } = await import('@/app/book/BookingMap');
  return { default: () => BookingMap };
});
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('mapbox-gl', () => {
  class FakeMap {
    constructor(options: { center?: [number, number] }) {
      gl.initialize(options);
      if (options?.center) gl.center = { lng: options.center[0], lat: options.center[1] };
    }
    addControl = gl.addControl;
    remove = gl.remove;
    on(event: string, handler: (event: { error: Error }) => void) {
      gl.handlers.set(event, handler);
      gl.listeners.set(event, [...(gl.listeners.get(event) ?? []), handler as (event?: unknown) => void]);
    }
    off(event: string, handler?: unknown) {
      gl.handlers.delete(event);
      gl.listeners.set(event, (gl.listeners.get(event) ?? []).filter((h) => handler !== undefined && h !== handler));
    }
    getCenter() { return { ...gl.center }; }
    isMoving() { return gl.moving; }
    flyTo(options?: unknown) { gl.flyTo(options); /* the camera moves only when a test says so */ }
    fitBounds() {}
    addSource() {}
    addLayer() {}
    getLayer() { return undefined; }
    getSource() { return undefined; }
    setPaintProperty() {}
    setLayoutProperty() {}
    hasImage() { return true; }
    addImage() {}
    getStyle() { return { layers: [], sources: {} }; }
    setStyle() {}
  }
  class Control {}
  class Marker {
    setLngLat() { return this; }
    addTo() { return this; }
    remove() {}
    getElement() { return document.createElement('div'); }
  }
  class LngLatBounds { extend() { return this; } }
  return { default: { Map: FakeMap, Marker, LngLatBounds, supported: gl.supported, NavigationControl: Control, AttributionControl: Control } };
});

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';

const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';
const TRICICLO = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b', slug: 'triciclo_basico', name_es: 'Triciclo',
  is_active: true, base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10,
  min_fare_cup: 1250, max_passengers: 4,
};
const A = { place_name: 'Capitolio Nacional', address: 'La Habana Vieja, La Habana', latitude: 23.1352, longitude: -82.3597 };
const B = { place_name: 'Hotel Nacional de Cuba', address: 'Plaza de la Revolución, La Habana', latitude: 23.1437, longitude: -82.3816 };
const A_FULL = 'Capitolio Nacional, Prado e/ Dragones y San José, La Habana Vieja, La Habana';
const B_FULL = 'Hotel Nacional de Cuba, Calle O e/ 19 y 21, Plaza de la Revolución, La Habana';
const bookText = (key: string) => tr(`book.${key}`, { ns: 'web' });
let backend: FakeSupabase;
let profile: Record<string, unknown> | null = null;
/** Cross streets by latitude (rounded to 4 decimals); a promise holds the answer. */
let crossStreets: Map<string, { row: unknown; gate?: Promise<void> }> = new Map();
const latKey = (lat: number) => lat.toFixed(4);

const geo = vi.hoisted(() => ({
  fix: null as null | { latitude: number; longitude: number },
  // Review round 2 (B07): holds the first answer of watchPosition.
  gate: null as null | Promise<void>,
}));

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  clearPoiCaches();
  crossStreets = new Map([
    [latKey(A.latitude), { row: { main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'La Habana Vieja' } }],
    [latKey(B.latitude), { row: { main_street: 'Calle O', cross_streets: ['19', '21'], municipality: 'Plaza de la Revolución' } }],
  ]);
  profile = null;
  geo.fix = null;
  geo.gate = null;
  gl.flyTo.mockReset();
  gl.supported.mockReset().mockReturnValue(false);
  gl.initialize.mockReset();
  gl.handlers.clear();
  gl.listeners.clear();
  gl.moving = false;
  gl.center = { lng: 0, lat: 0 };
  navigation.router.push.mockReset();
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void) => {
        if (geo.fix) {
          const fix = geo.fix;
          void (geo.gate ?? Promise.resolve()).then(() => setTimeout(() => ok({ coords: fix }), 0));
        }
        return 1;
      },
      clearWatch: () => undefined,
      getCurrentPosition: (ok: (p: { coords: { latitude: number; longitude: number } }) => void, fail: (e: { code: number }) => void) => {
        if (geo.fix) ok({ coords: geo.fix }); else fail({ code: 1 });
      },
    },
  });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([]));
  backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', async (req) => {
    const body = req.body as { p_lat: number };
    const hit = crossStreets.get(latKey(body.p_lat));
    if (!hit) return json([]);
    if (hit.gate) await hit.gate;
    return json([hit.row]);
  });
  backend.onPath('/rest/v1/customer_profiles', (req) => (profile ? restRowsResponse(req, [profile]) : emptyRestResponse(req)));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [] }));
  await backend.signIn(RIDER);
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

const field = (key: string) => getField(bookText(key)) as HTMLInputElement;
const rides = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));

async function pick(key: string, query: string, result: { place_name: string; address: string; latitude: number; longitude: number }, extra: Record<string, unknown> = {}) {
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...result, matchedCategory: 'tourism', source: 'google', ...extra }] }));
  await typeInto(field(key), query);
  await press(await waitFor(() => getByText(result.place_name), 8000));
  await flush();
}

async function requestButton() {
  await press(getButton(/^Triciclo/));
  return waitFor(() => {
    const button = getButton(bookText('request_now_aria'));
    expect(isDisabled(button)).toBe(false);
    return button;
  }, 8000);
}

const fire = async (event: string) => {
  await act(async () => { for (const h of gl.listeners.get(event) ?? []) h({}); });
};

describe('B10: the ride carries the names and their streets', { timeout: 30_000 }, () => {
  it('A and B reach the ride with their streets and their own points, and the fields keep the names', async () => {
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', A);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await waitFor(() => {
      expect(field('pickup_placeholder').value).toContain('Capitolio Nacional');
      expect(field('pickup_placeholder').value).toContain('Prado e/ Dragones y San José');
      expect(field('dropoff_placeholder').value).toContain('Hotel Nacional de Cuba');
    }, 8000);
    await press(await requestButton());
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), 8000);
    expect(rides()).toHaveLength(1);
    expect(rides()[0]?.body).toMatchObject({
      pickup_address: A_FULL,
      dropoff_address: B_FULL,
      pickup_location: 'POINT(-82.3597 23.1352)',
      dropoff_location: 'POINT(-82.3816 23.1437)',
    });
  });

  it('a request sent while the streets are still coming waits for them', async () => {
    let releaseA!: () => void;
    crossStreets.get(latKey(A.latitude))!.gate = new Promise<void>((r) => { releaseA = r; });
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', A);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    const button = await requestButton();
    await press(button);
    await new Promise((r) => setTimeout(r, 300));
    expect(rides()).toHaveLength(0);
    releaseA();
    await waitFor(() => expect(rides()).toHaveLength(1), 8000);
    expect(rides()[0]?.body).toMatchObject({ pickup_address: A_FULL, dropoff_address: B_FULL });
  });

  it('a street that never comes leaves the name and the original address', async () => {
    // Its own point: the late answer lands after this test and may fill the
    // lookup cache, which must not touch the other tests' points.
    // Review round 2 (B10): the street is held until the test lets it go, after
    // the ride is created; the wait is counted from the pick, never from here.
    const SLOW = { ...A, latitude: 23.1312 };
    let releaseSlow!: () => void;
    crossStreets.set(latKey(SLOW.latitude), { row: { main_street: 'Tarde', cross_streets: ['X', 'Y'] }, gate: new Promise<void>((r) => { releaseSlow = r; }) });
    crossStreets.delete(latKey(B.latitude));
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', SLOW);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 9000);
    expect(rides()[0]?.body).toMatchObject({
      pickup_address: 'Capitolio Nacional, La Habana Vieja, La Habana',
      dropoff_address: 'Hotel Nacional de Cuba, Plaza de la Revolución, La Habana',
      pickup_location: `POINT(${SLOW.longitude} ${SLOW.latitude})`,
    });
    releaseSlow();
  });
});

describe('B09: editing an endpoint drops its point', { timeout: 30_000 }, () => {
  it('typing a new destination keeps the text and nothing is requested until a new pick', async () => {
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', A);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    const button = await requestButton();
    await typeInto(field('dropoff_placeholder'), 'Teatro Martí');
    await press(button);
    await press(getButton(bookText('request_now_aria')));
    await new Promise((r) => setTimeout(r, 500));
    await flush();
    expect(rides()).toHaveLength(0);
    expect(field('dropoff_placeholder').value).toBe('Teatro Martí');
    expect(isDisabled(getButton(bookText('request_now_aria')))).toBe(true);
  });
});

describe('B03: no map, the destination is searched from the booking origin', { timeout: 30_000 }, () => {
  it('a pickup restored in Baracoa finds a destination next to it', async () => {
    const BARACOA = { latitude: 20.347, longitude: -74.496 };
    const CASTILLO = { place_name: 'Hotel El Castillo', address: 'Calixto García, Baracoa, Guantánamo', latitude: 20.3445, longitude: -74.5005 };
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ pickup: { label: 'Malecón, Baracoa', address: 'Malecón, Baracoa', ...BARACOA } }));
    backend.onPath('/rest/v1/rpc/search_pois_smart', (req) => {
      const body = req.body as { lat: number | null };
      return json(body.lat != null && Math.abs(body.lat - BARACOA.latitude) < 0.5
        ? [{ id: 9, name: CASTILLO.place_name, display_name: CASTILLO.place_name, category: 'hotel', tricigo_category: 'hotel', address: CASTILLO.address, latitude: CASTILLO.latitude, longitude: CASTILLO.longitude, distance_m: 500, confidence: 0.9 }]
        : []);
    });
    await renderScreen(BookPage);
    await waitFor(() => expect(document.body.textContent).toContain('Malecón, Baracoa'), 8000);
    await typeInto(field('dropoff_placeholder'), 'Hotel Castillo');
    await press(await waitFor(() => getByText(CASTILLO.place_name), 8000));
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 8000);
    expect(rides()[0]?.body).toMatchObject({ dropoff_location: `POINT(${CASTILLO.longitude} ${CASTILLO.latitude})` });
  });
});

describe('B12: a saved place gives its details to the note of its endpoint', { timeout: 30_000 }, () => {
  it('Museo with Puerta azul: note in the pickup, moved by a swap, cleared on replacement, never an address', async () => {
    profile = { user_id: RIDER.id, saved_locations: [{ label: 'Museo', address: A_FULL, latitude: A.latitude, longitude: A.longitude, kind: 'other', details: 'Puerta azul' }] };
    await renderScreen(BookPage);
    await act(async () => { field('pickup_placeholder').dispatchEvent(new FocusEvent('focus')); field('pickup_placeholder').focus(); });
    await press(await waitFor(() => getByText('Museo'), 8000));
    await flush();
    const pickupNote = () => getField(bookText('pickup_notes_label')) as HTMLInputElement;
    await waitFor(() => expect(pickupNote().value).toBe('Puerta azul'), 8000);
    expect(field('pickup_placeholder').value).not.toBe('Museo');
    expect(localStorage.getItem('tricigo_recent_addresses') ?? '').not.toContain('Museo');

    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(getButton(bookText('swap_aria')));
    const dropoffNote = () => getField(bookText('dropoff_notes_label')) as HTMLInputElement;
    await waitFor(() => expect(dropoffNote().value).toBe('Puerta azul'), 8000);
    expect(pickupNote().value).toBe('');
    // Swap back, then replace the pickup: its note goes.
    await press(getButton(bookText('swap_aria')));
    await waitFor(() => expect(pickupNote().value).toBe('Puerta azul'), 8000);
    await pick('pickup_placeholder', 'Capitolio', A);
    await waitFor(() => expect(pickupNote().value).toBe(''), 8000);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(pickupNote(), 'Puerta azul');
      pickupNote().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 8000);
    const body = rides()[0]!.body as Record<string, unknown>;
    expect(body.pickup_notes).toBe('Puerta azul');
    expect(body.pickup_address).toBe(A_FULL);
    expect(JSON.stringify(body)).not.toContain('Museo');
    expect(String(body.dropoff_address)).not.toContain('Puerta azul');
  });
});

describe('B07 and B08: the GPS never takes over a pickup', { timeout: 30_000 }, () => {
  it('B07: a late GPS answer does not replace a pickup confirmed on the map', async () => {
    gl.supported.mockReturnValue(true);
    let releaseGps!: () => void;
    geo.fix = { latitude: 23.1251, longitude: -82.3702 };
    crossStreets.set(latKey(23.1251), { row: { main_street: 'GPSviejo', cross_streets: ['Azul', 'Rojo'], municipality: 'Vedado' }, gate: new Promise<void>((r) => { releaseGps = r; }) });
    crossStreets.set(latKey(23.1136), { row: { main_street: 'Manual', cross_streets: ['Uno', 'Dos'], municipality: 'Vedado' } });
    await renderScreen(BookPage);
    await fire('load');
    const confirm = () => getButton(bookText('confirm_pickup'));
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    await press(confirm());
    await waitFor(() => expect(field('pickup_placeholder').value).toContain('Manual e/ Uno y Dos'), 8000);
    releaseGps();
    await new Promise((r) => setTimeout(r, 600));
    await flush();
    expect(field('pickup_placeholder').value).toContain('Manual e/ Uno y Dos');
    expect(field('pickup_placeholder').value).not.toContain('GPSviejo');
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 8000);
    expect(rides()[0]?.body).toMatchObject({ pickup_location: 'POINT(-82.3666 23.1136)' });
  });

  it('B08: a fix in São Paulo never becomes the pickup; a fix in La Habana does', async () => {
    geo.fix = { latitude: -23.5505, longitude: -46.6333 };
    crossStreets.set(latKey(-23.5505), { row: { main_street: 'Rua Augusta', cross_streets: ['Paulista', 'Oscar Freire'], municipality: 'São Paulo' } });
    const first = await renderScreen(BookPage);
    await new Promise((r) => setTimeout(r, 800));
    await flush();
    expect(field('pickup_placeholder').value).toBe('');
    await first.unmount();

    clearPoiCaches();
    geo.fix = { latitude: 23.1352, longitude: -82.3597 };
    await renderScreen(BookPage);
    await waitFor(() => expect(field('pickup_placeholder').value).toContain('Prado'), 8000);
  });
});

// ─── Review round 2 (Codex tg126 code review, FIX_NAO_CONFIRMADO) ───

const GPS = { latitude: 23.1251, longitude: -82.3702 };
/** Hold the browser's first position; the GPS point has its own street. */
function holdFirstFix() {
  let release!: () => void;
  geo.fix = GPS;
  geo.gate = new Promise<void>((r) => { release = r; });
  crossStreets.set(latKey(GPS.latitude), { row: { main_street: 'GPSviejo', cross_streets: ['Azul', 'Rojo'], municipality: 'Vedado' } });
  return () => release();
}
const flewToGps = () => gl.flyTo.mock.calls.some(([o]) => {
  const c = (o as { center?: [number, number] } | undefined)?.center;
  return !!c && Math.abs(c[1] - GPS.latitude) < 1e-6;
});
async function afterLateFix(release: () => void) {
  gl.flyTo.mockClear();
  release();
  await new Promise((r) => setTimeout(r, 800));
  await flush();
}

describe('review round 2: B07 the first late GPS fix never takes over a pickup being edited', { timeout: 30_000 }, () => {
  it('typing in the pickup before the first fix', async () => {
    gl.supported.mockReturnValue(true);
    const release = holdFirstFix();
    await renderScreen(BookPage);
    await fire('load');
    await typeInto(field('pickup_placeholder'), 'Teatro Marti');
    await afterLateFix(release);
    expect(field('pickup_placeholder').value).toBe('Teatro Marti');
    expect(field('pickup_placeholder').value).not.toContain('GPSviejo');
    expect(flewToGps()).toBe(false);
  });

  it('moving the map before the first fix', async () => {
    gl.supported.mockReturnValue(true);
    const release = holdFirstFix();
    await renderScreen(BookPage);
    await fire('load');
    await act(async () => { for (const h of gl.listeners.get('movestart') ?? []) h({ originalEvent: {} }); });
    await afterLateFix(release);
    expect(field('pickup_placeholder').value).toBe('');
    expect(flewToGps()).toBe(false);
  });

  it('clearing the pickup before the first fix', async () => {
    gl.supported.mockReturnValue(true);
    const release = holdFirstFix();
    await renderScreen(BookPage);
    await fire('load');
    await typeInto(field('pickup_placeholder'), 'Teatro Marti');
    await press(queryAllButtons(tr('ride.clear_search_a11y', { ns: 'rider' }))[0]!);
    await afterLateFix(release);
    expect(field('pickup_placeholder').value).toBe('');
    expect(flewToGps()).toBe(false);
  });

  it('the explicit "use my location" still fills the pickup', async () => {
    gl.supported.mockReturnValue(true);
    const release = holdFirstFix();
    await renderScreen(BookPage);
    await fire('load');
    await typeInto(field('pickup_placeholder'), 'Teatro Marti');
    await afterLateFix(release);
    expect(field('pickup_placeholder').value).toBe('Teatro Marti');
    await press(await waitFor(() => getButton(bookText('map_use_my_location')), 8000));
    await waitFor(() => expect(field('pickup_placeholder').value).toContain('GPSviejo'), 8000);
  });
});

const C = { place_name: 'Teatro Marti', address: 'Prado, La Habana Vieja, La Habana', latitude: 23.136, longitude: -82.3701 };
/** Hold the next call of a service method; the rest pass through. */
function holdNext<T extends object, K extends keyof T>(service: T, method: K, answer?: unknown) {
  const real = (service[method] as unknown as (...a: unknown[]) => Promise<unknown>).bind(service);
  const original = answer === undefined ? real : async () => answer;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let held = 0;
  const spy = vi.spyOn(service, method as never).mockImplementation((async (...args: unknown[]) => {
    held += 1;
    if (held === 1) await gate;
    return original(...args);
  }) as never);
  return { release, called: () => spy.mock.calls.length > 0 };
}

describe('review round 2: B09 an edit while the request waits cancels it', { timeout: 30_000 }, () => {
  for (const side of ['pickup', 'dropoff'] as const) {
    it(`editing the ${side} during the price refresh creates no ride and publishes no old price`, async () => {
      await renderScreen(BookPage);
      await pick('pickup_placeholder', 'Capitolio', A);
      await pick('dropoff_placeholder', 'Hotel Nacional', B);
      const button = await requestButton();
      const hold = holdNext(rideService, 'getLocalFareEstimate');
      await press(button);
      await waitFor(() => expect(hold.called()).toBe(true), 8000);
      await typeInto(field(`${side}_placeholder`), 'Teatro Marti');
      hold.release();
      await new Promise((r) => setTimeout(r, 600));
      await flush();
      expect(rides()).toHaveLength(0);
      expect(isDisabled(getButton(bookText('request_now_aria')))).toBe(true);
      // A new confirmed pick books the new route, priced again.
      await pick(`${side}_placeholder`, 'Teatro Martí', C);
      await press(await requestButton());
      await waitFor(() => expect(rides()).toHaveLength(1), 8000);
      expect(String((rides()[0]!.body as Record<string, unknown>)[`${side}_location`])).toBe(`POINT(${C.longitude} ${C.latitude})`);
    });
  }

  it('editing the destination during the wallet check creates no ride', async () => {
    localStorage.setItem('tricigo_payment_method', 'tricicoin');
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', A);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    const button = await requestButton();
    const hold = holdNext(walletService, 'getBalance', { available: 1_000_000, held: 0, balance: 1_000_000 });
    await press(button);
    await waitFor(() => expect(hold.called()).toBe(true), 8000);
    await typeInto(field('dropoff_placeholder'), 'Teatro Marti');
    hold.release();
    await new Promise((r) => setTimeout(r, 600));
    await flush();
    expect(rides()).toHaveLength(0);
  });
});

describe('review round 2: B10 a stop changed while its street is coming cancels the request', { timeout: 30_000 }, () => {
  /** A ride with stops is created in one call (create_ride_with_stops, 00773). */
  const creations = () => backend.requests.filter((r) => r.method === 'POST'
    && (r.path.startsWith('/rest/v1/rides') || r.path.includes('/rpc/create_ride_with_stops')));
  beforeEach(() => {
    backend.onPath('/rest/v1/rpc/create_ride_with_stops', (req) => {
      const body = req.body as { p_ride: object };
      return json({ ...body.p_ride, id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() });
    });
  });
  async function addStop(place: typeof C, query: string) {
    await press(getButton(new RegExp(`^\\+ ${bookText('add_stop')}`)));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [{ ...place, matchedCategory: 'tourism', source: 'google' }] }));
    await typeInto(getField(bookText('stop_placeholder')), query);
    await press(await waitFor(() => getByText(place.place_name), 8000));
    await flush();
  }

  for (const change of ['remove', 'replace'] as const) {
    it(`${change} the stop: no ride with the old stop, and the new request is priced again`, async () => {
      let releaseStop!: () => void;
      crossStreets.set(latKey(C.latitude), { row: { main_street: 'Prado', cross_streets: ['Neptuno', 'Virtudes'] }, gate: new Promise<void>((r) => { releaseStop = r; }) });
      await renderScreen(BookPage);
      await pick('pickup_placeholder', 'Capitolio', A);
      await pick('dropoff_placeholder', 'Hotel Nacional', B);
      await addStop(C, 'Teatro Marti');
      await press(await requestButton());
      await new Promise((r) => setTimeout(r, 200));
      await press(getButton(bookText('remove_stop_aria').replace('{{n}}', '1')));
      if (change === 'replace') {
        const D = { place_name: 'Parque Central', address: 'Prado, La Habana Vieja, La Habana', latitude: 23.1371, longitude: -82.3591 };
        await addStop(D, 'Parque Central');
      }
      releaseStop();
      await new Promise((r) => setTimeout(r, 600));
      await flush();
      expect(creations()).toHaveLength(0);
      // The rider confirms the new route: priced again, without the old stop.
      await press(await requestButton());
      await waitFor(() => expect(creations()).toHaveLength(1), 9000);
      const body = creations()[0]!.body as Record<string, unknown>;
      expect(JSON.stringify(body)).not.toContain('Teatro Marti');
      if (change === 'remove') expect(body.stops_surcharge_cup ?? 0).toBe(0);
    });
  }
});

describe('review v2 B13: an optional cross street never makes a valid address invalid', { timeout: 30_000 }, () => {
  /** The pickup A with a building name of n letters, and its base text (no street line). */
  const longA = (n: number) => ({ ...A, address: `Edificio ${'A'.repeat(n)}, La Habana Vieja, La Habana` });
  const baseOf = (p: ReturnType<typeof longA>) => pickedLabel({ displayName: p.place_name, address: p.address }, null);
  /** The letters that make the base exactly `len` characters long. */
  const lettersFor = (len: number) => 440 + (len - baseOf(longA(440)).length);

  it('the reviewer probe: a 497-character base whose street would make it 527', async () => {
    const pickup = longA(440);
    expect(baseOf(pickup)).toHaveLength(497);
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', pickup);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 9000);
    expect(rides()[0]?.body).toMatchObject({ pickup_address: baseOf(pickup), dropoff_address: B_FULL });
  });

  it('the same base without any cross street also creates exactly one ride', async () => {
    crossStreets.delete(latKey(A.latitude));
    const pickup = longA(440);
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', pickup);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 9000);
    expect(rides()[0]?.body).toMatchObject({ pickup_address: baseOf(pickup) });
  });

  it('a base of exactly 500 characters is sent whole', async () => {
    const pickup = longA(lettersFor(500));
    expect(baseOf(pickup)).toHaveLength(500);
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', pickup);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(await requestButton());
    await waitFor(() => expect(rides()).toHaveLength(1), 9000);
    expect(rides()[0]?.body).toMatchObject({ pickup_address: baseOf(pickup) });
  });

  it('a base of 501 characters is never cut: no ride and a translated message', async () => {
    const pickup = longA(lettersFor(501));
    expect(baseOf(pickup)).toHaveLength(501);
    await renderScreen(BookPage);
    await pick('pickup_placeholder', 'Capitolio', pickup);
    await pick('dropoff_placeholder', 'Hotel Nacional', B);
    await press(await requestButton());
    await waitFor(() => expect(document.body.textContent).toContain(bookText('address_too_long').replace('{{max}}', '500')), 9000);
    await flush();
    expect(rides()).toHaveLength(0);
    expect(document.body.textContent).not.toContain('Too big');
  });
});

describe('review v2 B14: no map, a stop is searched from the booking origin', { timeout: 30_000 }, () => {
  it('a route in Baracoa finds a stop next to it, without naming the town', async () => {
    const BARACOA = { latitude: 20.347, longitude: -74.496 };
    const CASTILLO = { place_name: 'Hotel El Castillo', address: 'Calixto García, Baracoa, Guantánamo', latitude: 20.3445, longitude: -74.5005 };
    const MARTI = { name: 'Parque Martí', address: 'Maceo, Baracoa, Guantánamo', latitude: 20.3462, longitude: -74.4978 };
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ pickup: { label: 'Malecón, Baracoa', address: 'Malecón, Baracoa', ...BARACOA } }));
    const origins: Array<number | null> = [];
    backend.onPath('/rest/v1/rpc/search_pois_smart', (req) => {
      const body = req.body as { query?: string; p_query?: string; lat: number | null };
      const text = JSON.stringify(body);
      const near = body.lat != null && Math.abs(body.lat - BARACOA.latitude) < 0.5;
      if (/parque/i.test(text)) origins.push(body.lat);
      if (!near) return json([]);
      if (/parque/i.test(text)) return json([{ id: 11, name: MARTI.name, display_name: MARTI.name, category: 'park', tricigo_category: 'park', address: MARTI.address, latitude: MARTI.latitude, longitude: MARTI.longitude, distance_m: 120, confidence: 0.9 }]);
      return json([{ id: 9, name: CASTILLO.place_name, display_name: CASTILLO.place_name, category: 'hotel', tricigo_category: 'hotel', address: CASTILLO.address, latitude: CASTILLO.latitude, longitude: CASTILLO.longitude, distance_m: 500, confidence: 0.9 }]);
    });
    backend.onPath('/rest/v1/rpc/create_ride_with_stops', (req) => {
      const body = req.body as { p_ride: object };
      return json({ ...body.p_ride, id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() });
    });
    await renderScreen(BookPage);
    await waitFor(() => expect(document.body.textContent).toContain('Malecón, Baracoa'), 8000);
    await typeInto(field('dropoff_placeholder'), 'Hotel Castillo');
    await press(await waitFor(() => getByText(CASTILLO.place_name), 8000));
    await flush();
    await press(getButton(new RegExp(`^\\+ ${bookText('add_stop')}`)));
    await typeInto(getField(bookText('stop_placeholder')), 'Parque Marti');
    await press(await waitFor(() => getByText(MARTI.name), 8000));
    await flush();
    expect(origins.length).toBeGreaterThan(0);
    for (const lat of origins) expect(Math.abs((lat ?? 0) - BARACOA.latitude)).toBeLessThan(0.5);
    await press(await requestButton());
    const creations = () => backend.requests.filter((r) => r.method === 'POST' && r.path.includes('/rpc/create_ride_with_stops'));
    await waitFor(() => expect(creations()).toHaveLength(1), 9000);
    const sent = JSON.stringify(creations()[0]!.body);
    expect(sent).toContain(String(MARTI.longitude));
    expect(sent).toContain(String(MARTI.latitude));
  });
});
