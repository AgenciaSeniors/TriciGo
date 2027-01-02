// ============================================================
// The web build of the app has the map of the phone (TG-8): the same notices, lines, stops and
// vehicle, and the same care with an answer that arrives late. The real screens and WebMapView, over a
// stand-in of mapbox-gl.
// ============================================================
import { createRequire } from 'node:module';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, createElement, type ComponentType } from 'react';
import { Platform } from 'react-native';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { mapBasePaint } from '@tricigo/utils';
import { setOnlineStatus } from '@tricigo/api';

const PLACES = {
  Origen: { address: 'El Capitolio', latitude: 23.1352, longitude: -82.3597 },
  Destino: { address: 'Hotel Nacional', latitude: 23.1428, longitude: -82.3829 },
};
const next = vi.hoisted(() => ({ dropoff: null as null | { address: string; latitude: number; longitude: number }, center: null as null | ((c: { lng: number; lat: number }) => void) }));
const net = vi.hoisted(() => ({ down: false, asked: 0, ends: [] as number[], geocode: 'Calle 23' as string | null }));
vi.mock('@tricigo/utils', async (original) => {
  const route = async (points: Array<{ lat: number; lng: number }>) => {
    net.asked += 1;
    net.ends.push(points.at(-1)!.lat);
    return net.down ? null : { coordinates: points.map((p) => [p.lat, p.lng]), distance_m: 3000, duration_s: 600 };
  };
  return { ...(await original<typeof import('@tricigo/utils')>()), fetchRoute: (a: never, b: never) => route([a, b]), fetchMultiStopRoute: route, reverseGeocode: async () => net.geocode };
});
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const field = placeholder.split(' ')[0] as keyof typeof PLACES;
    return createElement('button', { type: 'button', onClick: () => onSelect(field === 'Destino' ? next.dropoff ?? PLACES[field] : PLACES[field]) }, `elegir ${field}`);
  },
}));

interface FakeLayer { id: string; paint: Record<string, unknown> }
const maps: FakeMap[] = [];
let markers: FakeMarker[] = [];
class FakeMap {
  style: string; styles: string[]; layers: FakeLayer[] = []; removed = false; options: { container: HTMLElement; style: string };
  sources = new Map<string, { data: { geometry: { coordinates: number[][] } }; setData: (d: never) => void }>();
  handlers = new Map<string, Set<(e?: unknown) => void>>();
  center = { lng: -82.3597, lat: 23.1352 };
  constructor(o: { container: HTMLElement; style: string }) { this.options = o; this.style = o.style; this.styles = [o.style]; maps.push(this); }
  on(n: string, h: (e?: unknown) => void) { this.handlers.set(n, (this.handlers.get(n) ?? new Set()).add(h)); return this; }
  off(n: string, h: (e?: unknown) => void) { this.handlers.get(n)?.delete(h); return this; }
  emit(n: string, e?: unknown) { for (const h of [...(this.handlers.get(n) ?? [])]) h(e); }
  setStyle(u: string) { this.style = u; this.styles.push(u); this.layers = []; this.sources.clear(); }
  load() { this.layers = mapBasePaint('light').map(({ id }) => ({ id, paint: {} })); this.emit('style.load'); this.emit('load'); }
  getLayer(id: string) { return this.layers.find((l) => l.id === id); }
  addLayer(l: FakeLayer) { this.layers.push(l); }
  removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); }
  setPaintProperty(id: string, n: string, v: unknown) { this.getLayer(id)!.paint[n] = v; }
  getSource(id: string) { return this.sources.get(id); }
  addSource(id: string, s: { data: never }) { const e = { data: s.data as never, setData: (d: never) => { e.data = d; } }; this.sources.set(id, e); }
  removeSource(id: string) { this.sources.delete(id); }
  fitBounds() {} easeTo() {} flyTo() {} addControl() {} resize() {} getCanvas() { return document.createElement('canvas'); }
  getCenter() { return this.center; }
  getZoom() { return 15; }
  remove() { this.removed = true; }
}
class FakeMarker {
  at: number[] = []; options: { element: HTMLElement; anchor?: string };
  constructor(o: { element: HTMLElement; anchor?: string }) { this.options = o; }
  setLngLat(at: number[]) { this.at = at; return this; }
  addTo() { markers.push(this); return this; }
  remove() { markers = markers.filter((m) => m !== this); }
}

const phone = Platform.OS;
let restore = () => undefined as void;
let HomeScreen: ComponentType; let WebMapView: ComponentType<Record<string, unknown>>; let RideMapView: ComponentType<Record<string, unknown>>;
let useRideStore: typeof import('@/stores/ride.store').useRideStore; let useAuthStore: typeof import('@/stores/auth.store').useAuthStore;
beforeAll(async () => {
  Object.assign(Platform, { OS: 'web' });
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  const sdk = createRequire(import.meta.url)('mapbox-gl');
  const { Map: M, Marker, NavigationControl, LngLatBounds, accessToken } = sdk;
  restore = () => { Object.assign(sdk, { Map: M, Marker, NavigationControl, LngLatBounds, accessToken }); };
  Object.assign(sdk, { Map: FakeMap, Marker: FakeMarker, NavigationControl: class {}, LngLatBounds: class { extend() { return this; } } });
  HomeScreen = (await import('../../../app/(tabs)/index')).default as never;
  WebMapView = (await import('@/components/WebMapView')).WebMapView as never;
  RideMapView = (await import('@/components/RideMapView')).RideMapView as never;
  ({ useRideStore } = await import('@/stores/ride.store'));
  ({ useAuthStore } = await import('@/stores/auth.store'));
}, 60_000);
afterAll(() => { restore(); Object.assign(Platform, { OS: phone }); vi.unstubAllEnvs(); });

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const CONFIG = { id: '22222222-2222-4222-8222-222222222222', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4 };
const STOP = { latitude: 23.1385, longitude: -82.37 };
const DRIVER = { latitude: 23.129, longitude: -82.3601 };
const A = '55555555-5555-4555-8555-555555555555';
const B = '66666666-6666-4666-8666-666666666666';
const ride = (status: string, extra: Record<string, unknown> = {}) => ({
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, status, driver_id: status === 'searching' ? null : A, service_type: 'moto_standard', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio', dropoff_location: { latitude: 23.1428, longitude: -82.3829 }, dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 1766, estimated_fare_trc: 1766, discount_amount_cup: 0, estimated_distance_m: 3200, estimated_duration_s: 720, final_fare_cup: null, scheduled_at: null, is_scheduled: false,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...extra,
});
let backend: FakeSupabase; let askedFor: string[] = [];
beforeEach(async () => {
  maps.length = 0; markers = []; askedFor = [];
  Object.assign(net, { down: false, asked: 0, ends: [], geocode: 'Calle 23' }); next.dropoff = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([{ id: 'w', address: 'Neptuno', sort_order: 1, ...STOP, arrived_at: null, departed_at: null }]));
  backend.onPath('/rest/v1/rpc/get_driver_position_v2', (req) => {
    askedFor.push((req.body as { p_driver_id: string }).p_driver_id);
    return json([{ ...DRIVER, heading: 90, speed: 5, recorded_at: new Date().toISOString(), age_s: 1 }]);
  });
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...CONFIG, slug }] : []);
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER as never);
});
afterEach(() => { vi.useRealTimers(); useRideStore.setState({ guestRidesEnabled: false }); });
const map = () => maps.at(-1)!;
const settle = (ms = 100) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const line = (id: string) => map().getSource(id)?.data.geometry.coordinates ?? null;
const texts = () => markers.map((m) => m.options.element.textContent);

describe('the web build', () => {
  it('a style that did not come: it is said and asked again, as on the phone', async () => {
    vi.useFakeTimers();
    await renderScreen(WebMapView, { pickup: PLACES.Origen, dropoff: PLACES.Destino } as never);
    await act(async () => { map().emit('error', { error: new Error('Failed to fetch') }); });
    await act(async () => { setOnlineStatus(false); setOnlineStatus(true); window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect({ said: screenText().includes(tr('map.load_failed', { ns: 'rider' })), asked: map().styles.length + maps.length - 1 }).toEqual({ said: true, asked: 2 });
  });

  it('the ride in progress: its stop and the vehicle are on the map, and the pickup is behind', async () => {
    useRideStore.setState({ activeRide: ride('in_progress') as never, flowStep: 'active' });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride('in_progress') as never]));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(askedFor.length).toBeGreaterThan(0), 5000);
    await act(async () => map().load());
    await settle(300);
    // The pins the web map has: the disc of the pickup, stops with their number, the drop, and nothing else.
    expect({ markers: markers.map((m) => m.at), numbers: texts().filter(Boolean) }).toEqual({
      markers: expect.arrayContaining([[STOP.longitude, STOP.latitude], [DRIVER.longitude, DRIVER.latitude]]), numbers: ['1'],
    });
  }, 30_000);

  it('the search of a ride with a stop, found again after opening the page: the line and the stop', async () => {
    useRideStore.setState({ guestRidesEnabled: true, activeRide: ride('searching') as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(maps.length).toBeGreaterThan(0), 5000);
    await act(async () => map().load());
    await settle(500);
    expect({ line: line('route'), numbers: texts().filter(Boolean) }).toEqual({ line: expect.any(Array), numbers: ['1'] });
  }, 30_000);

  it('another destination whose route could not be read: the line of the one before goes', async () => {
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('elegir Origen')));
    await press(getButton('elegir Destino'));
    await settle();
    await act(async () => map().load());
    expect(line('route')?.at(-1)).toEqual([PLACES.Destino.longitude, PLACES.Destino.latitude]);
    net.down = true;
    next.dropoff = { address: 'Miramar', latitude: 23.118, longitude: -82.427 };
    await press(getButton('elegir Destino'));
    await settle(500);
    expect(markers.at(-1)!.at).toEqual([-82.427, 23.118]);
    expect(line('route')?.at(-1) ?? null).not.toEqual([PLACES.Destino.longitude, PLACES.Destino.latitude]);
  }, 30_000);

  it('the ride passed to another driver between two readings: the map asks for the new one', async () => {
    useRideStore.setState({ activeRide: ride('accepted') as never, flowStep: 'active' });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...useRideStore.getState().activeRide } as never]));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(askedFor).toContain(A), 5000);
    await act(async () => { useRideStore.setState({ activeRide: ride('accepted', { driver_id: B, updated_at: new Date(Date.now() + 5000).toISOString() }) as never }); });
    askedFor = [];
    await settle(2500);
    expect([...new Set(askedFor)]).toEqual([B]);
  }, 30_000);

  it('with a ride on the screen, the line of the form behind it is not asked for', async () => {
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('elegir Origen')));
    next.dropoff = { address: 'Miramar', latitude: 23.118, longitude: -82.427 };
    net.down = true;
    await press(getButton('elegir Destino'));
    await settle();
    expect(net.ends).toContain(23.118);
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride('in_progress') as never]));
    await act(async () => { useRideStore.setState({ activeRide: ride('in_progress') as never, flowStep: 'active' }); });
    await settle(500);
    vi.useFakeTimers();
    net.ends = [];
    await act(async () => { setOnlineStatus(false); setOnlineStatus(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(net.ends.length).toBeGreaterThan(0);
    expect(net.ends).not.toContain(23.118);
  }, 30_000);

  it('a zoom with the wheel stops following the ride, as a finger does; the camera\'s own does not', async () => {
    await renderScreen(RideMapView, { fullscreen: true, pickupLocation: PLACES.Origen, dropoffLocation: PLACES.Destino, rideStatus: 'accepted', vehicleType: 'auto', driverLocation: DRIVER, driverHeading: 0 } as never);
    await act(async () => map().load());
    const recentre = () => document.querySelector(`[aria-label="${tr('home.recenter_fab', { ns: 'rider' })}"]`);
    await act(async () => { map().emit('zoomstart', {}); });
    expect(recentre()).toBeNull();
    await act(async () => { map().emit('zoomstart', { originalEvent: {} }); });
    expect(recentre()).not.toBeNull();
  });

  it('the point under the pin whose address could not be read can be confirmed, as on the phone', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(maps.length).toBeGreaterThan(0), 5000);
    await settle(700);
    map().center = { lng: -82.38, lat: 23.13 };
    await act(async () => { map().emit('moveend'); });
    await settle(700);
    const canConfirm = () => Array.from(document.querySelectorAll('button')).some((b) => b.textContent === 'Confirmar');
    expect(canConfirm()).toBe(true); // control: with an address it can
    net.geocode = null;
    map().center = { lng: -82.39, lat: 23.14 };
    await act(async () => { map().emit('moveend'); });
    await settle(700);
    net.geocode = 'Calle 21';
    await act(async () => { setOnlineStatus(false); setOnlineStatus(true); window.dispatchEvent(new Event('online')); });
    await settle(6000);
    expect({ canConfirm: canConfirm(), says: screenText().includes('Calle 21') }).toEqual({ canConfirm: true, says: true });
  }, 30_000);

  it('no token in the build: it says there is no map, as on the phone', async () => {
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', '');
    await renderScreen(RideMapView, { pickupLocation: PLACES.Origen, dropoffLocation: PLACES.Destino } as never);
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
    expect(screenText()).toContain(tr('map.unavailable', { ns: 'rider' }));
  });

  it('the map has a name for who does not see it, as on the phone', async () => {
    await renderScreen(RideMapView, { pickupLocation: PLACES.Origen, dropoffLocation: PLACES.Destino } as never);
    expect(document.querySelector(`[aria-label="${tr('map.ride_map', { ns: 'rider' })}"]`)).not.toBeNull();
  });

  it('the position of the browser that answers late does not replace the pickup that was chosen', async () => {
    let answer: ((p: unknown) => void) | null = null;
    vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { geolocation: { getCurrentPosition: (ok: never) => { answer = ok; } } }));
    try {
      await renderScreen(HomeScreen);
      await waitFor(() => expect(answer).toBeTypeOf('function'), 5000);
      await press(getButton('elegir Origen'));
      await press(getButton('elegir Destino'));
      await settle();
      expect(markers.map((m) => m.at)).toContainEqual([PLACES.Origen.longitude, PLACES.Origen.latitude]);
      net.geocode = 'Avenida 5ta, Miramar';
      await act(async () => { answer!({ coords: { latitude: 23.111, longitude: -82.44 } }); });
      await settle(300);
      expect(markers.map((m) => m.at)).toContainEqual([PLACES.Origen.longitude, PLACES.Origen.latitude]);
    } finally { vi.unstubAllGlobals(); }
  }, 30_000);

  it('the map of the saved places whose style did not come: it is said and asked again', async () => {
    const { default: SavedLocationsMapWeb } = await import('@/components/SavedLocationsMapWeb');
    vi.useFakeTimers();
    await renderScreen(SavedLocationsMapWeb as never, { locations: [{ label: 'Casa', kind: 'home', ...PLACES.Origen }] } as never);
    expect(maps.length).toBeGreaterThan(0);
    await act(async () => { map().emit('error', { error: new Error('Failed to fetch') }); });
    await act(async () => { setOnlineStatus(false); setOnlineStatus(true); window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect({ said: screenText(), asked: map().styles.length + maps.length - 1 }).toEqual({ said: expect.stringContaining(tr('map.load_failed', { ns: 'rider' })), asked: 2 });
  });
});
