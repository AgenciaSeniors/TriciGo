import { act, Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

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
vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import BookError from '@/app/book/error';
import SavedLocationsMap from '@/app/profile/saved-locations/SavedLocationsMap';
import TrackingMap from '@/app/track/TrackingMap';
import { StopPickerMap } from '@/app/track/[id]/StopPickerMap';
import { getRequestButton } from './requestButton';
import { finishStyle, gl, onMap, resetMapbox, theMap } from './support/fakeMapbox';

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
  resetMapbox();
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
  expect(getRequestButton()).toBeTruthy();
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
    gl.supported = false;
    await renderScreen(BookRoute);
    expect(getByText('No pudimos mostrar el mapa en este navegador. Puedes escribir el origen y el destino igual.')).toBeTruthy();
    expect(getField(bookText('pickup_placeholder'))).toBeTruthy();
    expect(getField(bookText('dropoff_placeholder'))).toBeTruthy();
  });

  it('can request a ride from typed addresses when WebGL is unsupported', async () => {
    gl.supported = false;
    await renderScreen(BookRoute);
    expectBookingFallback();
    expect(gl.maps).toEqual([]);

    await pickAddress('pickup_placeholder', 'capit', PICKUP);
    await pickAddress('dropoff_placeholder', 'hotel nac', DROPOFF);
    await press(getButton(/^Triciclo/));
    const request = await waitFor(() => {
      const button = getRequestButton();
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
    gl.constructorError = new Error('Failed to initialize WebGL');
    await renderScreen(BookRoute);
    expectBookingFallback();
  });

  it('keeps the form and removes the map when its context reports a startup error', async () => {
    await renderScreen(BookRoute);
    const map = theMap();
    await onMap('error', { error: new Error('Error creating WebGL context') });
    expectBookingFallback();
    expect(map.removed).toBe(true);
    expect(map.listeners()).toBe(0);
  });

  it('creates the map and keeps its controls when WebGL is supported', async () => {
    await renderScreen(BookRoute);
    const container = document.querySelector('.booking-map-canvas .map-canvas');
    expect(container).toBeTruthy();
    expect(gl.maps).toHaveLength(1);
    expect(theMap().container).toBe(container);
    expect(theMap().options.attributionControl).toBe(false);
    expect(theMap().controls).toHaveLength(2);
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
    gl.supported = false;
    await renderScreen(MapSlot);
    expect(getByText(expectedNotice)).toBeTruthy();
    expect(screenText()).not.toContain(notice());
    expect(gl.maps).toEqual([]);
  });
});

// TG-126 (F25): the point the rider confirms is the point the page describes.
// The map used to start in the middle of Cuba (21.5, -79.5) while the page
// looked up La Habana, and "Confirmar recogida" sent the middle of Cuba with La
// Habana's text. TG-33: both open on the whole island now, which is no point.
describe('/book map confirm (TG-126 F25)', { timeout: 30_000 }, () => {
  const byHand = (center: [number, number]) => act(async () => theMap().moveByHand({ center, zoom: 15 }));
  const confirm = () => getButton(bookText('confirm_pickup'));

  it('an untouched map confirms nothing, and a closer one the point it shows and describes', async () => {
    const asked: Array<{ p_lat?: number; p_lng?: number }> = [];
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => {
      asked.push(req.body as { p_lat?: number; p_lng?: number });
      return json([{ main_street: 'Prado', cross_streets: ['Neptuno', 'Virtudes'], municipality: 'Centro Habana' }]);
    });
    await renderScreen(BookRoute);
    expect(theMap().options.center).toEqual([-79.5, 21.5]);
    await finishStyle();
    expect(screenText()).toContain(bookText('map_come_closer'));
    await new Promise((r) => setTimeout(r, 600));
    await flush();
    expect(isDisabled(confirm())).toBe(true);
    // Nobody asks for the address of the middle of Cuba.
    expect(asked.some((b) => b.p_lat === 21.5)).toBe(false);
    await byHand([-82.3745, 23.1204]);
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    // The page looked up the point the map shows (a late lookup of the previous test may also land here).
    expect(asked.some((b) => b.p_lat === 23.1204 && b.p_lng === -82.3745)).toBe(true);

    await press(confirm());
    await pickAddress('dropoff_placeholder', 'hotel nac', DROPOFF);
    await press(getButton(/^Triciclo/));
    const request = await waitFor(() => {
      const button = getRequestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, 8000);
    await press(request);
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), 8000);
    const rides = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(rides).toHaveLength(1);
    expect(rides[0]?.body).toMatchObject({ pickup_location: 'POINT(-82.3745 23.1204)' });
    expect(JSON.stringify(rides[0]?.body)).not.toContain('-79.5');
  });

  it('after a pan the old text cannot confirm the new point, and a moving camera cannot confirm', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    await renderScreen(BookRoute);
    await finishStyle();
    await byHand([-82.3666, 23.1136]);
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);

    gl.holdMoves = true;
    await byHand([-82.3816, 23.1437]);
    expect(isDisabled(confirm())).toBe(true);
    await act(async () => theMap().finishMove());
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    // The camera drifts with no move end: a click describes the new point first.
    theMap().drift([-82.36, 23.13]);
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
    gl.holdMoves = true;
    await byHand([-82.3816, 23.1437]);
    await finishStyle();
    await new Promise((r) => setTimeout(r, 900));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(isDisabled(confirm())).toBe(true);
    await press(confirm());
    expect(queryAllButtons(bookText('confirm_dropoff'))).toHaveLength(0);

    await act(async () => theMap().finishMove());
    await waitFor(() => expect(isDisabled(confirm())).toBe(false), 8000);
    await press(confirm());
    await waitFor(() => expect(queryAllButtons(bookText('confirm_dropoff'))).toHaveLength(1), 8000);
  });
});
