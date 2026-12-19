import { act, Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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
    flyTo() { /* the camera moves only when a test says so */ }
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
  class AttributionControl { constructor(public options: unknown) {} }
  class Marker {
    setLngLat() { return this; }
    addTo() { return this; }
    remove() {}
    getElement() { return document.createElement('div'); }
  }
  class LngLatBounds { extend() { return this; } }
  return { default: { Map: FakeMap, Marker, LngLatBounds, supported: gl.supported, NavigationControl: Control, AttributionControl } };
});

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import BookError from '@/app/book/error';
import SavedLocationsMap from '@/app/profile/saved-locations/SavedLocationsMap';
import TrackingMap from '@/app/track/TrackingMap';
import { StopPickerMap } from '@/app/track/[id]/StopPickerMap';

class BookRoute extends Component<Record<string, never>, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  render() {
    return this.state.error
      ? <BookError error={this.state.error} reset={() => this.setState({ error: null })} />
      : <BookPage />;
  }
}

const PICKUP = { place_name: 'El Capitolio', address: 'Paseo del Prado, La Habana', latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { place_name: 'Hotel Nacional', address: 'Calle 21 y O, La Habana', latitude: 23.1426, longitude: -82.381 };
const TRICICLO = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b', slug: 'triciclo_basico', name_es: 'Triciclo',
  is_active: true, base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10,
  min_fare_cup: 1250, max_passengers: 4,
};
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';
const bookText = (key: string) => tr(`book.${key}`, { ns: 'web' });
const notice = () => bookText('map_unavailable_browser');
let backend: FakeSupabase;

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  gl.supported.mockReset().mockReturnValue(true);
  gl.initialize.mockReset();
  gl.handlers.clear();
  gl.listeners.clear();
  gl.moving = false;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  await backend.signIn(RIDER);
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function expectBookingFallback() {
  const mapSlot = document.querySelector('.book-map');
  expect(mapSlot?.textContent).toContain(notice());
  expect(getField(bookText('pickup_placeholder'))).toBeTruthy();
  expect(getField(bookText('dropoff_placeholder'))).toBeTruthy();
  expect(getButton(/^Triciclo/)).toBeTruthy();
  expect(getButton(bookText('request_now_aria'))).toBeTruthy();
  expect(queryAllButtons(bookText('confirm_pickup'))).toHaveLength(0);
  expect(queryAllButtons(bookText('map_reset_aria'))).toHaveLength(0);
  expect(mapSlot?.querySelector('.booking-map-canvas')).toBeNull();
  expect(screenText()).not.toContain(bookText('error_page_title'));
}

async function pickAddress(field: string, query: string, result: typeof PICKUP) {
  backend.onFunction('search-places-google', () => json({
    source: 'cache',
    data: [{ ...result, matchedCategory: 'tourism', source: 'google' }],
  }));
  await typeInto(getField(bookText(field)), query);
  await press(await waitFor(() => getByText(result.place_name), 8000));
}

describe('/book map startup (TG-153)', { timeout: 30_000 }, () => {
  it('keeps the typed pickup and destination notice in /book without WebGL', async () => {
    gl.supported.mockReturnValue(false);
    await renderScreen(BookRoute);
    expect(getByText('No pudimos mostrar el mapa en este navegador. Puedes escribir el origen y el destino igual.')).toBeTruthy();
    expect(getField(bookText('pickup_placeholder'))).toBeTruthy();
    expect(getField(bookText('dropoff_placeholder'))).toBeTruthy();
  });

  it('can request a ride from typed addresses when WebGL is unsupported', async () => {
    gl.supported.mockReturnValue(false);
    await renderScreen(BookRoute);
    expectBookingFallback();
    expect(gl.initialize).not.toHaveBeenCalled();

    await pickAddress('pickup_placeholder', 'capit', PICKUP);
    await pickAddress('dropoff_placeholder', 'hotel nac', DROPOFF);
    await press(getButton(/^Triciclo/));
    const request = await waitFor(() => {
      const button = getButton(bookText('request_now_aria'));
      expect(isDisabled(button)).toBe(false);
      return button;
    }, 8000);
    await press(request);

    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), 8000);
    const rides = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(rides).toHaveLength(1);
    expect(rides[0]?.body).toMatchObject({
      pickup_location: `POINT(${PICKUP.longitude} ${PICKUP.latitude})`,
      dropoff_location: `POINT(${DROPOFF.longitude} ${DROPOFF.latitude})`,
      service_type: 'triciclo_basico',
    });
  });

  it('keeps the form when the map constructor throws', async () => {
    gl.initialize.mockImplementation(() => { throw new Error('Failed to initialize WebGL'); });
    await renderScreen(BookRoute);
    expect(gl.initialize).toHaveBeenCalledTimes(1);
    expectBookingFallback();
  });

  it('keeps the form and removes the map when its context reports a startup error', async () => {
    await renderScreen(BookRoute);
    await act(async () => {
      gl.handlers.get('error')?.({ error: new Error('Error creating WebGL context') });
    });
    expectBookingFallback();
    expect(gl.remove).toHaveBeenCalledTimes(1);
    expect(gl.handlers.has('error')).toBe(false);
  });

  it('creates the map and keeps its controls when WebGL is supported', async () => {
    await renderScreen(BookRoute);
    const container = document.querySelector('.booking-map-canvas');
    expect(container).toBeTruthy();
    // TG-8: the Mapbox logo and one compact attribution, together top-left, clear of the confirm bar.
    expect(gl.initialize).toHaveBeenCalledWith(expect.objectContaining({ container, logoPosition: 'top-left' }));
    expect(gl.addControl).toHaveBeenCalledTimes(2);
    const attribution = gl.addControl.mock.calls.filter(([control]) => (control as { options?: unknown }).options !== undefined);
    expect(attribution).toEqual([[expect.objectContaining({ options: { compact: true } }), 'top-left']]);
    expect(getButton(bookText('confirm_pickup'))).toBeTruthy();
    expect(getButton(bookText('map_reset_aria'))).toBeTruthy();
    expect(screenText()).not.toContain(notice());
  });
});

describe('other web map slots (TG-153)', () => {
  it.each([
    ['tracking', () => <TrackingMap pickupLat={PICKUP.latitude} pickupLng={PICKUP.longitude} dropoffLat={DROPOFF.latitude} dropoffLng={DROPOFF.longitude} />, 'No pudimos mostrar el mapa en este navegador. Prueba con otro navegador o actualiza el que usas.'],
    ['stop picker', () => <StopPickerMap center={PICKUP} onConfirm={vi.fn()} onClose={vi.fn()} />, 'No pudimos mostrar el mapa en este navegador, así que aquí no puedes elegir la parada. Prueba con otro navegador o con la app.'],
    ['saved locations', () => <SavedLocationsMap locations={[]} />, 'No pudimos mostrar el mapa en este navegador. Prueba con otro navegador o actualiza el que usas.'],
  ] as const)('shows the appropriate notice in %s without WebGL', async (_, MapSlot, expectedNotice) => {
    gl.supported.mockReturnValue(false);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
    await renderScreen(MapSlot);
    expect(getByText(expectedNotice)).toBeTruthy();
    expect(screenText()).not.toContain(notice());
    expect(gl.initialize).not.toHaveBeenCalled();
  });
});

// TG-126 (F25): the point the rider confirms on an untouched map is the point
// the page describes. The map used to start in the middle of Cuba (21.5,
// -79.5) while the page looked up La Habana, and "Confirmar recogida" sent the
// middle of Cuba with La Habana's text.
describe('/book map confirm (TG-126 F25)', { timeout: 30_000 }, () => {
  const fire = async (event: string) => {
    await act(async () => { for (const h of gl.listeners.get(event) ?? []) h({}); });
  };
  const confirm = () => getButton(bookText('confirm_pickup'));

  it('an untouched map confirms the point it shows and describes', async () => {
    const asked: Array<{ p_lat?: number; p_lng?: number }> = [];
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => {
      asked.push(req.body as { p_lat?: number; p_lng?: number });
      return json([{ main_street: 'Prado', cross_streets: ['Neptuno', 'Virtudes'], municipality: 'Centro Habana' }]);
    });
    await renderScreen(BookRoute);
    expect(gl.initialize).toHaveBeenCalledWith(expect.objectContaining({ center: [-82.3666, 23.1136] }));
    expect(isDisabled(confirm())).toBe(true);
    await fire('load');
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    // The page looked up the point the map shows (a late lookup of the previous test may also land here).
    expect(asked.some((b) => b.p_lat === 23.1136 && b.p_lng === -82.3666)).toBe(true);

    await press(confirm());
    await pickAddress('dropoff_placeholder', 'hotel nac', DROPOFF);
    await press(getButton(/^Triciclo/));
    const request = await waitFor(() => {
      const button = getButton(bookText('request_now_aria'));
      expect(isDisabled(button)).toBe(false);
      return button;
    }, 8000);
    await press(request);
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), 8000);
    const rides = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(rides).toHaveLength(1);
    expect(rides[0]?.body).toMatchObject({ pickup_location: 'POINT(-82.3666 23.1136)' });
    expect(JSON.stringify(rides[0]?.body)).not.toContain('-79.5');
  });

  it('after a pan the old text cannot confirm the new point, and a moving camera cannot confirm', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    await renderScreen(BookRoute);
    await fire('load');
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);

    gl.moving = true;
    await fire('movestart');
    expect(isDisabled(confirm())).toBe(true);
    gl.center = { lng: -82.3816, lat: 23.1437 };
    gl.moving = false;
    await fire('moveend');
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    // The camera drifts with no move end: a click describes the new point first.
    gl.center = { lng: -82.36, lat: 23.13 };
    await press(confirm());
    // Not confirmed: still choosing the pickup, and the new point is looked up.
    expect(queryAllButtons(bookText('confirm_dropoff'))).toHaveLength(0);
    expect(isDisabled(confirm())).toBe(true);
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    await press(confirm());
    await waitFor(() => expect(queryAllButtons(bookText('confirm_dropoff'))).toHaveLength(1), 8000);
  });

  // Review round 1 (B06): a camera that starts moving before the map loads.
  it('a camera moving since before load cannot confirm until it stops and its point is described', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    await renderScreen(BookRoute);
    gl.moving = true;
    await fire('movestart');
    await fire('load');
    await new Promise((r) => setTimeout(r, 900));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(isDisabled(confirm())).toBe(true);
    await press(confirm());
    expect(queryAllButtons(bookText('confirm_dropoff'))).toHaveLength(0);

    gl.center = { lng: -82.3816, lat: 23.1437 };
    gl.moving = false;
    await fire('moveend');
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    await press(confirm());
    await waitFor(() => expect(queryAllButtons(bookText('confirm_dropoff'))).toHaveLength(1), 8000);
  });
});
