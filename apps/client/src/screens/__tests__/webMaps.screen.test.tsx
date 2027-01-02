// ============================================================
// The maps of the app's build for the web, in the brand's colours (TG-8).
//
// They were blue, green and red, kept the theme they were opened with, and RideMapView handed the
// route over as [lng, lat] to a map that reads [lat, lng]: the ride's detail and the search showed
// another place. mapbox-gl is a stand-in that keeps the layers, their paint and the markers, and
// drops them all when the style changes, as the real one does.
// ============================================================

import { createRequire } from 'node:module';
import { act, createElement, useState, type ComponentType } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { CUBA_CENTER, CUBA_DEFAULT_ZOOM, mapBasePaint, mapStyleFor, routeDashArray, MAP_ROUTE, MAP_THEME, MIN_PICK_ZOOM, type MapThemeName } from '@tricigo/utils';
import { contrast, parseColour } from './colour';

interface FakeLayer { id: string; source?: string; layout?: Record<string, unknown>; paint: Record<string, unknown> }
const maps: FakeMap[] = [];
let markers: FakeMarker[] = [];

class FakeMap {
  options: { style: string; container: HTMLElement };
  style: string;
  layers: FakeLayer[] = [];
  sources = new Map<string, { data: { geometry: { coordinates: number[][] } }; setData: (d: never) => void }>();
  handlers = new Map<string, Set<(e?: unknown) => void>>();
  fits: Array<{ box: number[][]; options: { padding: Record<string, number>; duration: number } }> = [];
  removed = false;
  constructor(options: { style: string; container: HTMLElement }) {
    this.options = options;
    this.style = options.style;
    maps.push(this);
  }
  on(name: string, handler: (e?: unknown) => void) { this.handlers.set(name, (this.handlers.get(name) ?? new Set()).add(handler)); return this; }
  off(name: string, handler: (e?: unknown) => void) { this.handlers.get(name)?.delete(handler); return this; }
  emit(name: string, e?: unknown) { for (const handler of [...(this.handlers.get(name) ?? [])]) handler(e); }
  setStyle(url: string) { this.style = url; this.layers = []; this.sources.clear(); }
  /** Mapbox finished loading the style: its own layers are there, with its own colours. */
  load() {
    this.layers = mapBasePaint('light').map(({ id }) => ({ id, paint: { 'mapbox-own': true } }));
    this.emit('style.load');
    this.emit('load');
  }
  getLayer(id: string) { return this.layers.find((l) => l.id === id); }
  addLayer(layer: FakeLayer, before?: string) {
    if (!this.layers.length) throw new Error('Style is not done loading');
    const at = before ? this.layers.findIndex((l) => l.id === before) : -1;
    if (at < 0) this.layers.push(layer); else this.layers.splice(at, 0, layer);
  }
  removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); }
  setPaintProperty(id: string, name: string, value: unknown) { this.getLayer(id)!.paint[name] = value; }
  getSource(id: string) { return this.sources.get(id); }
  addSource(id: string, source: { data: never }) {
    const entry = { data: source.data as never, setData: (d: never) => { entry.data = d; } };
    this.sources.set(id, entry);
  }
  removeSource(id: string) { this.sources.delete(id); }
  fitBounds(box: number[][], options: never) { this.fits.push({ box, options }); }
  flyTo = vi.fn();
  easeTo() {}
  addControl() {}
  getCanvas() { return document.createElement('canvas'); }
  getCenter() { return { lng: 0, lat: 0 }; }
  zoom = 14;
  getZoom() { return this.zoom; }
  resize() {}
  remove() { this.removed = true; }
}
class FakeMarker {
  at: number[] = [];
  options: { element: HTMLElement; anchor?: string };
  constructor(options: { element: HTMLElement; anchor?: string }) { this.options = options; }
  setLngLat(at: number[]) { this.at = at; return this; }
  addTo() { markers.push(this); return this; }
  remove() { markers = markers.filter((m) => m !== this); }
}
class FakeBounds { extend() { return this; } }

const originalPlatform = Platform.OS;
let restore: () => void;
let RideMapView: ComponentType<Record<string, unknown>>;
let WebMapView: ComponentType<Record<string, unknown>>;
let SavedMap: ComponentType<Record<string, unknown>>;
let theme: (scheme: MapThemeName) => Promise<void>;
beforeAll(async () => {
  Object.assign(Platform, { OS: 'web' });
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  const sdk = createRequire(import.meta.url)('mapbox-gl');
  const { Map: RealMap, Marker, NavigationControl, LngLatBounds, accessToken } = sdk;
  restore = () => Object.assign(sdk, { Map: RealMap, Marker, NavigationControl, LngLatBounds, accessToken });
  Object.assign(sdk, { Map: FakeMap, Marker: FakeMarker, NavigationControl: class {}, LngLatBounds: FakeBounds });
  const { themeStore } = await import('@/stores/theme.store');
  theme = (scheme) => act(async () => { themeStore.setState({ resolvedScheme: scheme }); });
  WebMapView = (await import('@/components/WebMapView')).WebMapView as never;
  SavedMap = (await import('@/components/SavedLocationsMapWeb')).default as never;
  RideMapView = (await import('@/components/RideMapView')).RideMapView as never;
});
afterAll(async () => {
  await theme('light');
  Object.assign(Platform, { OS: originalPlatform });
  restore();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  maps.length = 0;
  markers = [];
  await theme('light');
});

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const NEPTUNO = { latitude: 23.1385, longitude: -82.37 };
const VEDADO = { latitude: 23.129, longitude: -82.3601 };
const lngLat = (p: { latitude: number; longitude: number }) => [p.longitude, p.latitude];

let setProps: (props: Record<string, unknown>) => Promise<void>;
async function render(View: ComponentType<Record<string, unknown>>, initial: Record<string, unknown>) {
  let set: (p: Record<string, unknown>) => void = () => undefined;
  const screen = await renderScreen(() => {
    const [props, setState] = useState(initial);
    set = setState;
    return createElement(View, props);
  });
  setProps = (props) => act(async () => set({ ...initial, ...props }));
  return screen;
}
const map = () => maps.at(-1)!;
const load = () => act(async () => map().load());
const order = (id: string) => map().layers.findIndex((l) => l.id === id);
const paint = (id: string) => map().getLayer(id)!.paint;

const ride = {
  pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, waypointLocations: [NEPTUNO],
  routeCoordinates: [CAPITOLIO, NEPTUNO, HOTEL_NACIONAL], driverToPickupRoute: [VEDADO, CAPITOLIO],
};

/** Colours written in a marker, in its CSS or in its SVG. */
const coloursOf = (el: HTMLElement) => (el.outerHTML.match(/#[0-9a-f]{6}|rgba?\([^)]*\)/gi) ?? []);

describe.each<MapThemeName>(['light', 'dark'])('the ride in %s', (scheme) => {
  const tokens = MAP_THEME[scheme];

  it('has the brand\'s base, two strokes for the trip and dashes to the pickup, under the names', async () => {
    await theme(scheme);
    await render(RideMapView, ride);
    expect(map().style).toBe(mapStyleFor(scheme));
    await load();
    for (const { id, paint: wanted } of mapBasePaint(scheme)) expect(paint(id)).toMatchObject(wanted);
    expect(paint('routeLine')).toMatchObject({ 'line-color': tokens.route.center, 'line-width': MAP_ROUTE.preview.width });
    expect(paint('routeCasing')).toMatchObject({ 'line-color': tokens.route.casing, 'line-width': MAP_ROUTE.preview.casing });
    expect(paint('routeLine')).not.toHaveProperty('line-opacity');
    expect(paint('driverRouteLine')).toMatchObject({ 'line-color': tokens.route.center, 'line-dasharray': routeDashArray(MAP_ROUTE.approach) });
    expect(paint('driverRouteCasing')).not.toHaveProperty('line-dasharray');
    const names = order('road-label-simple');
    const lines = ['routeShadow', 'routeCasing', 'routeLine', 'driverRouteCasing', 'driverRouteLine'].map(order);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    expect(lines.every((at) => at > -1 && at < names)).toBe(true);
  });

  it('has the same pins as the phone, each on its point, and nothing blue, green or red', async () => {
    await theme(scheme);
    await render(RideMapView, ride);
    await load();
    const [pickup, stop, dropoff] = markers;
    expect(markers).toHaveLength(3);
    expect({ at: pickup!.at, anchor: pickup!.options.anchor }).toEqual({ at: lngLat(CAPITOLIO), anchor: 'center' });
    expect({ at: dropoff!.at, anchor: dropoff!.options.anchor }).toEqual({ at: lngLat(HOTEL_NACIONAL), anchor: 'bottom' });
    expect(parseColour(pickup!.options.element.style.background)).toEqual(parseColour(tokens.pickup.disc));
    expect(dropoff!.options.element.innerHTML).toContain(tokens.dropoff.fill);
    expect(stop!.options.element.textContent).toBe('1');
    expect(contrast(stop!.options.element.style.color, stop!.options.element.style.background)).toBeGreaterThanOrEqual(4.5);
    const allowed = [tokens.pickup.disc, tokens.pickup.dot, tokens.pickup.rim, tokens.route.center, '#FFFFFF', '#000000'].map((c) => parseColour(c).join());
    const used = markers.flatMap((m) => coloursOf(m.options.element)).map((c) => parseColour(c).join());
    expect(used.filter((c) => !allowed.includes(c))).toEqual([]);
  });
});

describe('the ride on the web', () => {
  it('keeps the number each stop has in the trip when the ones before it are gone', async () => {
    await render(RideMapView, { ...ride, waypointNumbers: [2] });
    await load();
    expect(markers).toHaveLength(3);
    expect(markers[1]!.options.element.textContent).toBe('2');
  });

  it('is drawn where it is: the route goes through the pickup and the destination', async () => {
    await render(RideMapView, ride);
    await load();
    const { coordinates } = map().getSource('route')!.data.geometry;
    expect(coordinates[0]).toEqual(lngLat(CAPITOLIO));
    expect(coordinates.at(-1)).toEqual(lngLat(HOTEL_NACIONAL));
    expect(map().getSource('driver-to-pickup-route')!.data.geometry.coordinates).toEqual([lngLat(VEDADO), lngLat(CAPITOLIO)]);
    const [sw, ne] = map().fits.at(-1)!.box;
    expect([sw, ne]).toEqual([[HOTEL_NACIONAL.longitude, CAPITOLIO.latitude], [CAPITOLIO.longitude, HOTEL_NACIONAL.latitude]]);
  });

  it('follows the theme while it is open, and keeps its lines', async () => {
    await render(RideMapView, ride);
    await load();
    await theme('dark');
    expect(map().style).toBe(mapStyleFor('dark'));
    await load();
    expect(paint('land')).toMatchObject({ 'background-color': MAP_THEME.dark.base.land });
    expect(paint('routeCasing')).toMatchObject({ 'line-color': MAP_THEME.dark.route.casing });
    expect(parseColour(markers[0]!.options.element.style.background)).toEqual(parseColour(MAP_THEME.dark.pickup.disc));
    expect(maps).toHaveLength(1);
  });

  it('takes a route that answers before the style, or after it, and takes it out when there is none', async () => {
    await render(WebMapView, { pickup: CAPITOLIO, dropoff: HOTEL_NACIONAL, routeCoords: [[23.1352, -82.3597], [23.1428, -82.3829]] });
    expect(order('routeLine')).toBe(-1);
    await load();
    expect(order('routeLine')).toBeGreaterThan(-1);
    const fits = map().fits.length;
    await setProps({ routeCoords: [[23.1352, -82.3597], [23.15, -82.37], [23.1428, -82.3829]] });
    expect(map().getSource('route')!.data.geometry.coordinates).toHaveLength(3);
    // A new route does not move the map (BUG-286).
    expect(map().fits).toHaveLength(fits);
    await setProps({ routeCoords: undefined });
    expect(order('routeLine')).toBe(-1);
    expect(map().getSource('route')).toBeUndefined();
  });

  it('draws the trip wider when it starts, on the same map, and thinner again for another one', async () => {
    const widths = () => ['routeLine', 'routeCasing'].map((id) => paint(id)['line-width']);
    await render(RideMapView, { ...ride, rideStatus: 'accepted' });
    await load();
    expect(widths()).toEqual([MAP_ROUTE.preview.width, MAP_ROUTE.preview.casing]);
    const shadow = paint('routeShadow')['line-width'] as number;
    await setProps({ rideStatus: 'in_progress' });
    expect(widths()).toEqual([MAP_ROUTE.active.width, MAP_ROUTE.active.casing]);
    expect(paint('routeShadow')['line-width']).toBeGreaterThan(shadow);
    expect(paint('routeLine')).not.toHaveProperty('line-cap');
    await setProps({ rideStatus: 'accepted' });
    expect(widths()).toEqual([MAP_ROUTE.preview.width, MAP_ROUTE.preview.casing]);
    expect(maps).toHaveLength(1);
  });

  it('leaving it takes the map and its markers away', async () => {
    const screen = await render(RideMapView, ride);
    await load();
    await screen.unmount();
    expect(map().removed).toBe(true);
    expect(markers).toEqual([]);
  });
});

describe('TG-33 · the booking map without a position', () => {
  it('opens on all of Cuba, and says when it is too far to choose a point', async () => {
    const onCenterChanged = vi.fn();
    await render(WebMapView, { zoom: 16, onCenterChanged });
    const { center, zoom } = map().options as unknown as { center: number[]; zoom: number };
    expect(center).toEqual(lngLat(CUBA_CENTER));
    expect(zoom).toBeLessThan(MIN_PICK_ZOOM);
    map().zoom = zoom;
    await act(async () => map().emit('moveend'));
    expect(onCenterChanged).toHaveBeenLastCalledWith({ lng: 0, lat: 0 }, true);
    map().zoom = 16;
    await act(async () => map().emit('moveend'));
    expect(onCenterChanged).toHaveBeenLastCalledWith({ lng: 0, lat: 0 }, false);
  });

  it('with a pickup it opens on its street', async () => {
    await render(WebMapView, { center: lngLat(CAPITOLIO), zoom: 16 });
    expect(map().options).toMatchObject({ center: lngLat(CAPITOLIO), zoom: 16 });
  });
});

describe('TG-33 · opening the saved places map', () => {
  const matanzas = { label: 'Casa', address: 'Matanzas', latitude: 23.046, longitude: -81.578 };
  const havana = { label: 'Trabajo', address: 'La Habana', ...CAPITOLIO };
  const abroad = { ...havana, latitude: 25.76, longitude: -80.19 };
  const invalid = { ...matanzas, longitude: NaN };
  const national = { center: lngLat(CUBA_CENTER), zoom: CUBA_DEFAULT_ZOOM };

  it('starts on the selected place by its original index, keeping only usable markers', async () => {
    const locations = [invalid, havana, abroad, matanzas];
    await render(SavedMap, { locations, selectedIndex: 3 });
    expect(map().options).toMatchObject({ center: lngLat(matanzas), zoom: 15 });
    expect(markers.map((m) => m.at)).toEqual([lngLat(havana), lngLat(matanzas)]);
    expect(map().fits).toHaveLength(0);
    await setProps({ selectedIndex: 1 });
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: lngLat(havana) }));
    await setProps({ selectedIndex: 2 });
    expect(map().fits).toHaveLength(1);
  });

  it('frames the only valid row, then resets to Cuba after a refresh removes it', async () => {
    await render(SavedMap, { locations: [abroad, matanzas, invalid], selectedIndex: 0 });
    expect(map().options).toMatchObject({ center: lngLat(matanzas), zoom: 15 });
    expect(markers.map((m) => m.at)).toEqual([lngLat(matanzas)]);
    await setProps({ locations: [abroad, invalid] });
    expect(markers).toHaveLength(0);
    expect(map().fits).toHaveLength(0);
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining(national));
  });

  // Codex on #2244: with a fixed zoom, a narrow map left out both ends of the island.
  it.each([320, 390, 960])('the national view shows all of Cuba in %i px, also once the last place is gone', async (width) => {
    const size = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    const mercator = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;
    const showsCuba = ({ center: [lng, lat], zoom }: { center: [number, number]; zoom: number }) => {
      const [across, up] = [width, 260].map((px) => (px * 360) / (512 * 2 ** zoom) / 2) as [number, number];
      // Cabo de San Antonio, Punta de Maisí, Cayo Cruz del Padre and Cabo Cruz.
      expect([lng - across < -84.95, lng + across > -74.13]).toEqual([true, true]);
      expect([mercator(lat) + up > mercator(23.28), mercator(lat) - up < mercator(19.83)]).toEqual([true, true]);
    };
    try {
      await render(SavedMap, { locations: [], height: 260 });
      showsCuba(map().options as never);
      await setProps({ locations: [matanzas] });
      await setProps({ locations: [] });
      showsCuba(map().flyTo.mock.calls.at(-1)![0] as never);
    } finally {
      size.mockRestore();
    }
  });

  it('keeps the picker steady during a list refresh and theme change', async () => {
    const locations = [matanzas, havana];
    await render(SavedMap, { locations, selectMode: true });
    expect(map().options).toMatchObject({ center: lngLat(matanzas) });
    expect(map().fits).toHaveLength(1);
    await setProps({ locations: locations.map((p) => ({ ...p })) });
    await theme('dark');
    await setProps({ locations: [havana] });
    expect(map().fits).toHaveLength(1);
    expect(map().flyTo).not.toHaveBeenCalled();
    await setProps({ locations: [havana], selectMode: false });
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: lngLat(havana) }));
  });

  it('does not pan back to the saved row when leaving the picker without a change', async () => {
    await render(SavedMap, { locations: [matanzas] });
    await setProps({ selectMode: true });
    await setProps({ selectMode: false });
    expect(map().flyTo).not.toHaveBeenCalled();
  });

  it('uses the last recent reading before an older storage hint', async () => {
    const { useRideStore } = await import('@/stores/ride.store');
    await AsyncStorage.setItem('last_known_location', JSON.stringify(havana));
    useRideStore.setState({ latestPosition: { ...matanzas, askedAt: performance.now() } });
    try {
      await render(SavedMap, { locations: [] });
      expect(map().options).toMatchObject({ center: lngLat(matanzas), zoom: 13 });
      expect(map().flyTo).not.toHaveBeenCalled();
    } finally {
      useRideStore.setState({ latestPosition: null });
    }
  });

  it('uses a local cached position for an empty list without making it a saved place', async () => {
    await AsyncStorage.setItem('last_known_location', JSON.stringify(matanzas));
    const onMapClick = vi.fn();
    await render(SavedMap, { locations: [], onMapClick });
    expect(map().options).toMatchObject(national);
    expect(map().flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: lngLat(matanzas), zoom: 13 }));
    expect(markers).toHaveLength(0);
    expect(onMapClick).not.toHaveBeenCalled();
  });

  it('keeps the national view for an out-of-country hint and an invalid saved record', async () => {
    await AsyncStorage.setItem('last_known_location', JSON.stringify(abroad));
    await render(SavedMap, { locations: [invalid] });
    expect(map().options).toMatchObject(national);
    expect(map().flyTo).not.toHaveBeenCalled();
    expect(markers).toHaveLength(0);
  });

  it.each(['pan', 'refresh', 'unmount'])('discards a delayed cache hint after %s', async (action) => {
    let resolve!: (value: string) => void;
    const read = vi.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise<string>((done) => { resolve = done; }));
    try {
      const screen = await render(SavedMap, { locations: [] });
      const original = map();
      expect(read).toHaveBeenCalledWith('last_known_location');
      if (action === 'pan') original.emit('movestart');
      if (action === 'refresh') await setProps({ locations: [matanzas] });
      if (action === 'unmount') await screen.unmount();
      await act(async () => { resolve(JSON.stringify(havana)); });
      expect(original.flyTo).not.toHaveBeenCalledWith(expect.objectContaining({ center: lngLat(havana) }));
      if (action === 'refresh') expect(original.flyTo).toHaveBeenCalledWith(expect.objectContaining({ center: lngLat(matanzas) }));
    } finally {
      read.mockRestore();
    }
  });
});

describe('the saved places on the web', () => {
  const places = [
    { label: 'Casa', address: 'Calle 23', ...CAPITOLIO }, { label: 'Trabajo', address: 'Línea', ...HOTEL_NACIONAL }, { label: 'Gimnasio', address: 'Neptuno', ...NEPTUNO },
  ];
  it.each<MapThemeName>(['light', 'dark'])('are neutral, the chosen one is orange, and each initial can be read (%s)', async (scheme) => {
    await theme(scheme);
    await render(SavedMap, { locations: places, selectedIndex: 1 });
    await load();
    expect(paint('land')).toMatchObject({ 'background-color': MAP_THEME[scheme].base.land });
    const discs = markers.map((m) => m.options.element.style.background).map((c) => parseColour(c).join());
    const { pickup, route } = MAP_THEME[scheme];
    expect(discs).toEqual([pickup.disc, route.center, pickup.disc].map((c) => parseColour(c).join()));
    expect(markers.map((m) => m.options.element.textContent)).toEqual(['C', 'T', 'G']);
    for (const { options: { element } } of markers) expect(contrast(element.style.color, element.style.background)).toBeGreaterThanOrEqual(4.5);
  });
});

// Codex, ninth review of TG-355: the map told its style had loaded to the theme it was opened with, so
// with another one the veil stayed over the map for good.
describe.each([
  ['the ride', () => WebMapView, { pickup: CAPITOLIO, dropoff: HOTEL_NACIONAL }],
  ['the saved places', () => SavedMap, { locations: [{ label: 'Casa', address: 'Calle 23', ...CAPITOLIO }] }],
] as const)('%s on the web, when the theme changes', (_name, view, props) => {
  const veil = () => document.querySelector('[data-testid="map-veil"]');
  const uncovered = () => waitFor(() => expect(veil()).toBeNull());

  it('is covered until the new style loads, and not after', async () => {
    await render(view(), props);
    await load();
    await uncovered();
    for (const scheme of ['dark', 'light'] as const) {
      await theme(scheme);
      expect(map().style).toBe(mapStyleFor(scheme));
      expect(veil()).not.toBeNull();
      await load();
      await uncovered();
    }
    expect(maps).toHaveLength(1);
  });

  it('is uncovered too when the theme changes before the first style loads', async () => {
    await render(view(), props);
    await theme('dark');
    await load();
    await uncovered();
    expect(paint('land')).toMatchObject({ 'background-color': MAP_THEME.dark.base.land });
  });
});
