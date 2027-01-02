// The map of the booking: it moves under a pin while an end is chosen, and then
// shows the whole trip, numbered stops included (TG-131), in the colours of the
// brand (TG-8).

import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUBA_CENTER, MAP_ROUTE, MAP_THEME, mapStyleFor, MIN_PICK_ZOOM, type MapThemeName } from '@tricigo/utils';
import { cleanupScreens, getButton, isDisabled, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));

import BookingMap, { type BookingMapProps } from '@/app/book/BookingMap';
import { setThemePreference } from '@/lib/webTheme';
import { finishStyle, gl, layoutChanged, lineOn, mapSize, markersOf, placeOf, resetMapbox, theMap } from './support/fakeMapbox';
import { finishDownloads, stubVehicleImages } from './support/vehicleImages';

const at = (label: string, latitude: number, longitude: number) => ({ label, address: label, latitude, longitude });
const noop = () => undefined;
const PROPS: BookingMapProps = {
  pickup: at('A', 23.13, -82.35), dropoff: at('B', 23.14, -82.38), waypoints: [at('S1', 23.12, -82.38), at('S2', 23.11, -82.4)],
  userLocation: null, onSetPickup: noop, onSetDropoff: noop, onRequestLocation: noop, onConfirmLocation: noop,
  locationLoading: false, locationError: 'denied', selectionStep: 'done', pickupAddress: null, dropoffAddress: null,
  centerAddress: null, centerAddressLoading: false, flyToTarget: null, routeCoords: null, routeLoading: false,
};
const CHOOSING: BookingMapProps = { ...PROPS, pickup: null, dropoff: null, waypoints: [], selectionStep: 'pickup', locationError: null };

let setProps: (props: Partial<BookingMapProps>) => void;
function Booking(first: BookingMapProps) {
  const [props, set] = useState(first);
  setProps = (next) => set((now) => ({ ...now, ...next }));
  return <BookingMap {...props} />;
}
const change = (props: Partial<BookingMapProps>) => act(async () => setProps(props));
const open = async (props: BookingMapProps) => {
  await renderScreen(Booking, props);
  await finishStyle();
};
const inView = (point: number[]) => {
  const { x, y } = theMap().project(point as [number, number]);
  return x > 0 && x < mapSize.width && y > 0 && y < mapSize.height;
};
const paintOf = (layer: string) => theMap().getLayer(layer)!.paint!;

beforeEach(() => {
  resetMapbox();
  stubVehicleImages();
  setThemePreference('light');
});
afterEach(async () => {
  await cleanupScreens();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setThemePreference('system');
});

describe('BookingMap', () => {
  it('numbers the stops, frames them and draws the line through them', async () => {
    await open(PROPS);
    expect(markersOf('map-stop').map((m) => [m.getElement().textContent, placeOf(m)])).toEqual([
      ['1', [-82.38, 23.12]], ['2', [-82.4, 23.11]],
    ]);
    for (const point of lineOn('route')) expect(inView(point), `${point} is in view`).toBe(true);
    expect(lineOn('route')).toEqual([[-82.35, 23.13], [-82.38, 23.12], [-82.4, 23.11], [-82.38, 23.14]]);
  });

  it('the denied location is said only while there is an end to choose', async () => {
    const denied = tr('book.map_location_denied', { ns: 'web' });
    const first = await renderScreen(BookingMap, { ...PROPS, dropoff: null, selectionStep: 'dropoff' });
    expect(screenText()).toContain(denied);
    await first.unmount();
    await renderScreen(BookingMap, PROPS);
    expect(screenText()).not.toContain(denied);
  });
});

describe.each<MapThemeName>(['light', 'dark'])('the trip in the %s theme (TG-8)', (theme) => {
  beforeEach(() => setThemePreference(theme));

  it('has the base, the route and the pins of the brand', async () => {
    await open(PROPS);
    expect(theMap().styles).toEqual([mapStyleFor(theme)]);
    expect(paintOf('land')['background-color']).toBe(MAP_THEME[theme].base.land);
    expect([paintOf('route-line')['line-color'], paintOf('route-line')['line-width']]).toEqual([MAP_THEME[theme].route.center, MAP_ROUTE.preview.width]);
    expect([paintOf('route-casing')['line-color'], paintOf('route-casing')['line-width']]).toEqual([MAP_THEME[theme].route.casing, MAP_ROUTE.preview.casing]);
    expect(markersOf('map-pickup').map(placeOf)).toEqual([[-82.35, 23.13]]);
    expect(markersOf('map-dropoff').map((m) => [placeOf(m), m.anchor])).toEqual([[[-82.38, 23.14], 'bottom']]);
  });
});

describe('the line of the trip (TG-8)', () => {
  const AROUND: [number, number][] = [[23.1301, -82.35], [23.17, -82.36], [23.1399, -82.38]];

  it('goes from pin to pin, and the camera shows all of it', async () => {
    await open({ ...PROPS, waypoints: [] });
    expect(inView([-82.36, 23.17])).toBe(false);
    await change({ routeCoords: AROUND });
    // The router stops at the nearest street: the line goes on to the two pins.
    expect(lineOn('route')[0]).toEqual([-82.35, 23.13]);
    expect(lineOn('route').at(-1)).toEqual([-82.38, 23.14]);
    expect(inView([-82.36, 23.17])).toBe(true);
  });

  it('is not a straight line while the real one is on its way', async () => {
    await open({ ...PROPS, routeLoading: true });
    expect(lineOn('route')).toEqual([]);
    await change({ routeLoading: false, routeCoords: AROUND });
    expect(lineOn('route')).toHaveLength(5);
  });

  it('keeps the trip through a change of theme', async () => {
    await open({ ...PROPS, routeCoords: AROUND });
    const line = lineOn('route');
    await act(async () => setThemePreference('dark'));
    await finishStyle();
    expect(lineOn('route')).toEqual(line);
    expect(paintOf('route-line')['line-color']).toBe(MAP_THEME.dark.route.center);
    expect(paintOf('route-casing')['line-color']).toBe(MAP_THEME.dark.route.casing);
  });
});

describe('choosing an end (TG-8)', () => {
  const pin = () => document.querySelector('.map-center-pin');

  it('the pin over the map is the one that will be left there', async () => {
    await open(CHOOSING);
    expect(pin()!.querySelector('.map-pickup')).not.toBeNull();
    // For the eye: the hint above says how it is used.
    expect(pin()!.getAttribute('aria-hidden')).toBe('true');
    const canvas = theMap().getCanvas();
    expect(document.getElementById(canvas.getAttribute('aria-describedby')!)!.textContent).toBe(tr('book.map_instruction_pickup', { ns: 'web' }));
    await change({ pickup: PROPS.pickup, selectionStep: 'dropoff' });
    expect(pin()!.querySelector('.map-dropoff svg')).not.toBeNull();
    await change({ dropoff: PROPS.dropoff, selectionStep: 'done' });
    expect(pin()).toBeNull();
  });

  it('the pickup that was just chosen is not under the pin of the destination', async () => {
    await open(CHOOSING);
    await change({ pickup: PROPS.pickup, selectionStep: 'dropoff' });
    const { x, y } = theMap().project(placeOf(markersOf('map-pickup')[0]!));
    // The pin of the destination is 48 px tall over the middle of the map.
    expect(Math.hypot(x - mapSize.width / 2, y - mapSize.height / 2)).toBeGreaterThan(60);
    expect(inView(placeOf(markersOf('map-pickup')[0]!))).toBe(true);
  });

  it('the person is a neutral dot with a name, and never a vehicle', async () => {
    await open({ ...CHOOSING, userLocation: { latitude: 23.13, longitude: -82.36 } });
    expect(markersOf('map-self').map((m) => [placeOf(m), m.getElement().getAttribute('aria-label')])).toEqual([[[-82.36, 23.13], 'Tu ubicación']]);
  });

  it('the vehicles near the pickup are there, and again after a change of theme', async () => {
    const nearbyVehicles = [{ driver_profile_id: 'd1', latitude: 23.131, longitude: -82.351, heading: 90, vehicle_type: 'moto', custom_per_km_rate_cup: null }];
    await open({ ...CHOOSING, nearbyVehicles: nearbyVehicles as never });
    await finishDownloads();
    const shown = () => (theMap().sources['nearby-vehicles']?.data.features ?? []).length;
    expect(shown()).toBe(1);
    await act(async () => setThemePreference('dark'));
    await finishStyle();
    await act(async () => undefined);
    expect(shown()).toBe(1);
    expect(theMap().getLayer('nearby-vehicles-layer')).toBeDefined();
    // The new style came without the drawings.
    expect(theMap().hasImage('nearby-moto')).toBe(true);
  });

  // The bar with the address takes 119 px from the map. The canvas kept its size,
  // and the point confirmed was 65 m away from the one under the pin (review of TG-8).
  it('after the trip is reset, the point it gives is the one under the pin', async () => {
    const centers: { latitude: number; longitude: number }[] = [];
    await open({ ...PROPS, waypoints: [], onMapCenterChange: (c) => centers.push(c) });
    await layoutChanged({ height: 420 });
    await change({ pickup: null, dropoff: null, selectionStep: 'pickup' });
    await layoutChanged({ height: 301 });
    const { lat, lng } = theMap().getCenter();
    expect(theMap().project([lng, lat])).toEqual({ x: mapSize.width / 2, y: 301 / 2 });
    expect(centers.at(-1)).toEqual({ latitude: lat, longitude: lng });
  });

  // Mapbox keeps the padding of a fitBounds for every view after it. With the uneven one of the
  // trip its center was 18 px under the pin, and another address was saved (review of TG-8).
  it.each(['as it is', 'after moving the map'])('after seeing the whole trip, the point confirmed %s is the one under the pin', async (how) => {
    const onConfirmLocation = vi.fn();
    let settled: { latitude: number; longitude: number } | null = null;
    await open({ ...PROPS, waypoints: [], onConfirmLocation, onMapCenterChange: (c) => { settled = c; } });
    await layoutChanged({ height: 420 });
    await change({ pickup: null, dropoff: null, selectionStep: 'pickup' });
    await layoutChanged({ height: 301 });
    if (how === 'after moving the map') await act(async () => theMap().moveByHand({ center: [-82.36, 23.12], zoom: 16 }));
    await change({ centerAddress: 'Calle 23 e/ L y M', centerAddressPoint: settled });
    await press(getButton(tr('book.confirm_pickup', { ns: 'web' })));
    expect(onConfirmLocation).toHaveBeenCalledOnce();
    const { latitude, longitude } = onConfirmLocation.mock.calls[0]![0];
    expect(theMap().project([longitude, latitude])).toEqual({ x: 390 / 2, y: 301 / 2 });
  });

  // TG-33: without a position it opened on La Habana, for a rider of any province.
  it('opens on all of Cuba, and confirms nothing until the map comes closer', async () => {
    const onMapCenterChange = vi.fn();
    await open({ ...CHOOSING, onMapCenterChange });
    expect(theMap().options.center).toEqual([CUBA_CENTER.longitude, CUBA_CENTER.latitude]);
    expect(theMap().getZoom()).toBeLessThan(MIN_PICK_ZOOM);
    const [far, tooFar] = onMapCenterChange.mock.lastCall!;
    expect(tooFar).toBe(true);
    const confirm = () => getButton(tr('book.confirm_pickup', { ns: 'web' }));
    await change({ centerAddress: 'Ciego de Ávila', centerAddressPoint: far });
    expect(isDisabled(confirm())).toBe(true);
    expect(screenText()).toContain(tr('book.map_come_closer', { ns: 'web' }));
    expect(screenText()).not.toContain('Ciego de Ávila');

    await act(async () => theMap().moveByHand({ center: [-81.5783, 23.0467], zoom: 15 }));
    const [near, stillFar] = onMapCenterChange.mock.lastCall!;
    expect(stillFar).toBe(false);
    await change({ centerAddress: 'Milanés e/ Ayuntamiento y Santa Teresa', centerAddressPoint: near });
    expect(isDisabled(confirm())).toBe(false);
  });

  // Codex on #2244: its bounds were lower than a phone is tall, and Mapbox came closer until they filled it.
  it.each([[320, 420], [390, 420], [668, 1000]])('shows both ends of Cuba in %i × %i, and up close it does not leave the country', async (width, height) => {
    Object.assign(mapSize, { width, height });
    await open(CHOOSING);
    expect(inView([-84.95, 21.87]), 'Cabo de San Antonio').toBe(true);
    expect(inView([-74.13, 20.24]), 'Punta de Maisí').toBe(true);

    const miami = { lng: -80.19, lat: 25.77 };
    await act(async () => theMap().moveByHand({ center: miami, zoom: 15 }));
    expect(theMap().getCenter().lat).toBeLessThan(23.8);
    await act(async () => theMap().moveByHand({ zoom: 4 }));
    await act(async () => theMap().moveByHand({ zoom: 4 }));
    expect(inView([-84.95, 21.87]) && inView([-74.13, 20.24]), 'all of it again, from up close').toBe(true);
  });

  it('a window that changes size is not the hand of the rider', async () => {
    const onUserMove = vi.fn();
    await open({ ...CHOOSING, onUserMove });
    Object.assign(mapSize, { width: 700 });
    await act(async () => window.dispatchEvent(new Event('resize')));
    await layoutChanged();
    expect(onUserMove).not.toHaveBeenCalled();
    await act(async () => theMap().moveByHand({ zoom: 15 }));
    expect(onUserMove).toHaveBeenCalledOnce();
  });

  it('one finger moves the map while a point is chosen, and the page once the trip is', async () => {
    const pageScrolls = () => theMap().getCanvasContainer().classList.contains('mapboxgl-scrollable-page');
    await open(CHOOSING);
    expect([theMap().cooperative, pageScrolls()]).toEqual([false, false]);
    await change({ pickup: PROPS.pickup, dropoff: PROPS.dropoff, selectionStep: 'done' });
    expect([theMap().cooperative, pageScrolls()]).toEqual([true, true]);
    expect(document.querySelector('.mapboxgl-touch-pan-blocker')!.textContent).toBe(tr('web:map.two_fingers'));
    expect(document.querySelector('.mapboxgl-scroll-zoom-blocker')!.textContent).toBe(tr('web:map.wheel_ctrl'));
    await change({ pickup: null, selectionStep: 'pickup' });
    expect([theMap().cooperative, pageScrolls()]).toEqual([false, false]);
  });

  it('does not open a map in a box without a size', async () => {
    Object.assign(mapSize, { width: 0, height: 0 });
    await renderScreen(Booking, CHOOSING);
    expect(gl.maps).toEqual([]);
    await layoutChanged({ width: 390, height: 420 });
    expect(gl.maps).toHaveLength(1);
  });
});
