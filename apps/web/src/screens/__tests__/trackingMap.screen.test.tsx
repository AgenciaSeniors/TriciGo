// ============================================================
// The map of a ride in the colours of the brand (TG-8), from the search to the
// destination: what it draws in each phase and in both themes, the route
// without the part already driven, the vehicle, the camera, the ride in words
// and what shows while there is no map.
//
// The real component on the stand-in of support/fakeMapbox.ts, with routes that
// answer when the test says so.
// ============================================================

import { act, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { MAP_ROUTE, MAP_THEME, mapStyleFor, type MapThemeName } from '@tricigo/utils';
import { advance, cleanupScreens, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { routeFixture, routePlace } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';

interface Point { lat: number; lng: number }
const routes = vi.hoisted(() => ({
  requests: [] as { through: { lat: number; lng: number }[]; answer: (r: unknown) => void }[],
}));

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('@tricigo/utils', async (original) => {
  const ask = (through: { lat: number; lng: number }[]) => new Promise((answer) => { routes.requests.push({ through, answer }); });
  return {
    ...(await original<typeof import('@tricigo/utils')>()),
    fetchRoute: (from: Point, to: Point) => ask([from, to]),
    fetchMultiStopRoute: (stops: Point[]) => ask(stops),
  };
});

import TrackingMap, { type TrackingMapProps } from '@/app/track/TrackingMap';
import { resetVehicleRoutes } from '@tricigo/api';
import { SosButton } from '@/app/track/[id]/SosButton';
import type { RideWithDriver } from '@tricigo/types';
import { setThemePreference } from '@/lib/webTheme';
import { finishImages, finishStyle, gl, layoutChanged, lineOn, mapSize, markersOf, onMap, placeOf, resetMapbox, theMap } from './support/fakeMapbox';
import { finishDownloads, stubVehicleImages } from './support/vehicleImages';

// A street from west to east: 0.01° of longitude is 1,022 m.
const LAT = 23.13;
const WEST: Point = { lat: LAT, lng: -82.39 };
const PICKUP: Point = { lat: LAT, lng: -82.38 };
const DROPOFF: Point = { lat: LAT, lng: -82.36 };
/** One street to the north, 1.1 km up. */
const NORTH: Point = { lat: 23.14, lng: -82.37 };
const place = ({ lat, lng }: Point) => [lng, lat];

let setProps: (props: Partial<TrackingMapProps>) => void;
function Ride(first: Partial<TrackingMapProps>) {
  const [props, set] = useState(first);
  setProps = (next) => set((now) => ({ ...now, ...next }));
  return (
    <TrackingMap pickupLat={PICKUP.lat} pickupLng={PICKUP.lng} dropoffLat={DROPOFF.lat} dropoffLng={DROPOFF.lng} vehicleType="triciclo" {...props} />
  );
}
const change = (props: Partial<TrackingMapProps>) => act(async () => setProps(props));
const driverAt = ({ lat, lng }: Point, heading?: number) => ({ driverLat: lat, driverLng: lng, driverHeading: heading });
const openRide = async (props: Partial<TrackingMapProps>) => {
  await renderScreen(Ride, props);
  await finishStyle();
};

/** The router answers a request with a line through some points, 10 min long. */
const answer = (request: (typeof routes.requests)[number], ...middle: Point[]) => act(async () => {
  const line = [request.through[0]!, ...middle, request.through.at(-1)!];
  request.answer({ coordinates: line.map((p) => [p.lat, p.lng]), distance_m: 2000, duration_s: 600 });
});
/** The last request between two points. */
const asked = (from: Point, to: Point) => {
  const found = [...routes.requests].reverse().find(({ through }) =>
    through[0]!.lng === from.lng && through[0]!.lat === from.lat && through.at(-1)!.lng === to.lng);
  if (!found) throw new Error('That route was not asked for');
  return found;
};

const paintOf = (layer: string) => theMap().getLayer(layer)!.paint!;
const strokeOf = (source: string) => ({ width: paintOf(`${source}-line`)['line-width'], casing: paintOf(`${source}-casing`)['line-width'] });
const coloursOf = (source: string) => ({ center: paintOf(`${source}-line`)['line-color'], casing: paintOf(`${source}-casing`)['line-color'] });
const widths = ({ width, casing }: { width: number; casing: number }) => ({ width, casing });
const words = () => document.querySelector('p[role="status"].sr-only')?.textContent ?? '';
const reduceMotion = () => vi.stubGlobal('matchMedia', (query: string) => (
  { matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }
));

beforeEach(() => {
  resetMapbox();
  stubVehicleImages();
  routes.requests = [];
  setThemePreference('light');
});

afterEach(async () => {
  await cleanupScreens();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setThemePreference('system');
  await i18n.changeLanguage('es');
});

describe.each<MapThemeName>(['light', 'dark'])('in the %s theme', (theme) => {
  const { base, route } = MAP_THEME[theme];
  beforeEach(() => setThemePreference(theme));

  it('the driver on the way: a dashed line to the pickup, and the trip in the thinner stroke', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    await answer(asked(WEST, PICKUP));
    await answer(asked(PICKUP, DROPOFF));

    expect(theMap().styles).toEqual([mapStyleFor(theme)]);
    expect(paintOf('land')['background-color']).toBe(base.land);
    expect(coloursOf('approach-route')).toEqual(route);
    expect(coloursOf('route')).toEqual(route);
    expect(strokeOf('approach-route')).toEqual(widths(MAP_ROUTE.approach));
    expect(strokeOf('route')).toEqual(widths(MAP_ROUTE.preview));
    expect(paintOf('approach-route-line')).toHaveProperty('line-dasharray');
    expect(paintOf('approach-route-casing')).not.toHaveProperty('line-dasharray');

    expect(lineOn('approach-route')).toEqual([place(PICKUP), place(WEST)]);
    expect(lineOn('route')).toEqual([place(PICKUP), place(DROPOFF)]);
    expect(markersOf('map-pickup').map((m) => [placeOf(m), m.anchor])).toEqual([[place(PICKUP), 'center']]);
    // The tip of the drop pin is on the place, not its middle.
    expect(markersOf('map-dropoff').map((m) => [placeOf(m), m.anchor])).toEqual([[place(DROPOFF), 'bottom']]);
  });

  it('on the way to the destination: the wider stroke, and the pickup is behind', async () => {
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await answer(asked(PICKUP, DROPOFF));
    expect(coloursOf('route')).toEqual(route);
    expect(strokeOf('route')).toEqual(widths(MAP_ROUTE.active));
    expect(lineOn('route')).toEqual([place(PICKUP), place(DROPOFF)]);
    expect(lineOn('approach-route')).toEqual([]);
    expect(markersOf('map-pickup')).toEqual([]);
    expect(markersOf('map-dropoff')).toHaveLength(1);
  });
});

describe('a change of theme in the middle of a ride', () => {
  it('repaints the base, the route and its stroke, and nothing else moves', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    await answer(asked(WEST, PICKUP));
    await answer(asked(PICKUP, DROPOFF));
    await change({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await answer(asked(PICKUP, DROPOFF));
    const line = lineOn('route');
    const camera = [theMap().getCenter(), theMap().getZoom()];
    const pins = theMap().markers.length;

    await act(async () => setThemePreference('dark'));
    await finishStyle();
    expect(theMap().styles.at(-1)).toBe(mapStyleFor('dark'));
    expect(paintOf('land')['background-color']).toBe(MAP_THEME.dark.base.land);
    expect(coloursOf('route')).toEqual(MAP_THEME.dark.route);
    expect(strokeOf('route')).toEqual(widths(MAP_ROUTE.active));
    expect(lineOn('route')).toEqual(line);
    expect([theMap().getCenter(), theMap().getZoom()]).toEqual(camera);
    expect(theMap().markers).toHaveLength(pins);
    // The same map, with its place names in Spanish again.
    expect(gl.maps).toHaveLength(1);
    expect(JSON.stringify(theMap().getLayer('settlement-major-label')!.layout)).toContain('name_es');
  });

  it('the trip that starts while the new style downloads has its own stroke when it comes', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    await answer(asked(WEST, PICKUP));
    await answer(asked(PICKUP, DROPOFF));
    await act(async () => setThemePreference('dark'));
    await change({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await finishStyle();
    expect(strokeOf('route')).toEqual(widths(MAP_ROUTE.active));
    expect(coloursOf('route')).toEqual(MAP_THEME.dark.route);
    expect(lineOn('approach-route')).toEqual([]);
  });
});

describe('what is already driven is not drawn', () => {
  it('the route starts at the vehicle and keeps every corner ahead', async () => {
    reduceMotion();
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await answer(asked(PICKUP, DROPOFF), { lat: LAT, lng: -82.37 }, NORTH, { lat: 23.14, lng: -82.36 });
    expect(lineOn('route')).toHaveLength(5);
    await change(driverAt({ lat: LAT, lng: -82.373 }));
    const line = lineOn('route');
    expect(line[0]![0]).toBeCloseTo(-82.373, 6);
    expect(line.slice(1)).toEqual([[-82.37, LAT], place(NORTH), [-82.36, 23.14], place(DROPOFF)]);
    expect(placeOf(markersOf('map-vehicle')[0]!)[0]).toBeCloseTo(line[0]![0]!, 6);
    // Up the second street: the first corner is behind.
    await change(driverAt({ lat: 23.135, lng: -82.37 }));
    expect(lineOn('route').slice(1)).toEqual([place(NORTH), [-82.36, 23.14], place(DROPOFF)]);
  });

  it("the way to the pickup shrinks from the driver's end, and at the pickup there is none", async () => {
    reduceMotion();
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    await answer(asked(WEST, PICKUP));
    await change(driverAt({ lat: LAT, lng: -82.385 }));
    const [start, end] = lineOn('approach-route');
    // Its dashes are counted from the pickup, so they stay where they are.
    expect(start).toEqual(place(PICKUP));
    expect(end![0]).toBeCloseTo(-82.385, 6);
    await change(driverAt({ lat: LAT, lng: -82.3802 }));
    expect(lineOn('approach-route')).toEqual([]);
  });

  it('a stop that was visited goes away with its part of the route', async () => {
    reduceMotion();
    const stop = { latitude: LAT, longitude: -82.37, sort_order: 1 };
    const second = { latitude: LAT, longitude: -82.365, sort_order: 2 };
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP), waypoints: [second, stop] });
    // In the order of the trip, whatever the order they came in.
    expect(asked(PICKUP, DROPOFF).through.map(place)).toEqual([place(PICKUP), [-82.37, LAT], [-82.365, LAT], place(DROPOFF)]);
    expect(markersOf('map-stop').map((m) => [m.getElement().textContent, m.getElement().getAttribute('aria-label')])).toEqual([
      ['1', 'Parada 1'], ['2', 'Parada 2'],
    ]);
    await change({ waypoints: [second, { ...stop, departed_at: '2026-12-23T15:00:00Z' }], ...driverAt({ lat: LAT, lng: -82.368 }) });
    // The one that is left keeps its number.
    expect(markersOf('map-stop').map((m) => m.getElement().textContent)).toEqual(['2']);
  });
});

describe('the route of the driver', () => {
  it('is asked for once while they follow it, and again when they take another street', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await answer(asked(PICKUP, DROPOFF));
    for (const lng of [-82.379, -82.378, -82.377]) {
      await advance(3000);
      await change(driverAt({ lat: LAT, lng }));
    }
    expect(routes.requests).toHaveLength(1);
    const away: Point = { lat: LAT + 0.002, lng: -82.376 };
    await advance(3000);
    await change(driverAt(away));
    expect(routes.requests).toHaveLength(2);
    // While it comes, and right after it, the driver keeps moving: nothing else is asked for.
    await advance(1000);
    await change(driverAt({ ...away, lat: LAT + 0.0025 }));
    await answer(asked(away, DROPOFF), { lat: LAT + 0.002, lng: -82.36 });
    expect(routes.requests).toHaveLength(2);
    await advance(3000);
    expect(lineOn('route')).toContainEqual([-82.36, LAT + 0.002]);
  });

  it('an answer that comes after a newer request is dropped', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    const old = asked(PICKUP, DROPOFF);
    // Nobody answered in 20 seconds: it is asked for again, with the driver in the same place.
    await advance(21_000);
    expect(routes.requests.at(-1)).not.toBe(old);
    await answer(routes.requests.at(-1)!, { lat: LAT, lng: -82.37 });
    await answer(old, NORTH);
    await advance(3000);
    expect(lineOn('route')).not.toContainEqual(place(NORTH));
    expect(lineOn('route')).toContainEqual([-82.37, LAT]);
  });

  it('when nobody can tell it, a straight line through what is left, until the connection is back', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await act(async () => asked(PICKUP, DROPOFF).answer(null));
    expect(lineOn('route')).toEqual([place(PICKUP), place(DROPOFF)]);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(routes.requests).toHaveLength(2);
    await answer(asked(PICKUP, DROPOFF), NORTH);
    await advance(3000);
    expect(lineOn('route')).toContainEqual(place(NORTH));
  });
});

describe('the vehicle', () => {
  const art = () => markersOf('map-vehicle')[0]!.getElement().querySelector<HTMLElement>('.map-vehicle-art')!;

  it('is 44 px from nose to tail, turned along its street and upright on a tilted map', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST, 200) });
    await answer(asked(WEST, PICKUP));
    await finishDownloads();
    expect(art().style.height).toBe('44px');
    expect(art().style.backgroundImage).toContain('/triciclo@2x.png');
    const [vehicle] = markersOf('map-vehicle');
    expect(vehicle!).toMatchObject({ anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'viewport' });
    // The street goes east; the phone says 200 degrees.
    await vi.waitFor(() => expect(vehicle!.getRotation()).toBeCloseTo(90, 0));
  });

  it('the Moto Deportiva is 10 % longer, over its glow and without the halo', async () => {
    await openRide({ rideStatus: 'driver_en_route', vehicleType: 'moto_deportiva', ...driverAt(WEST) });
    await finishDownloads();
    expect(art().style.height).toBe('48.4px');
    expect(art().style.backgroundImage).toContain('/moto@2x.png');
    expect(document.querySelector('.map-vehicle-halo')).toBeNull();
  });

  it('without its drawing it is an arrow, and never a vehicle that is not', async () => {
    await openRide({ rideStatus: 'driver_en_route', vehicleType: undefined, ...driverAt(WEST) });
    expect(document.querySelector('.map-vehicle-arrow svg')).not.toBeNull();
    await change({ vehicleType: 'bicicleta' });
    await finishDownloads('fail');
    expect(document.querySelector('.map-vehicle-arrow svg')).not.toBeNull();
  });

  it('a driver who arrived waits beside the pickup, not on top of it', async () => {
    reduceMotion();
    await openRide({ rideStatus: 'arrived_at_pickup', ...driverAt(PICKUP, 90) });
    const pickup = theMap().project(place(PICKUP) as [number, number]);
    const vehicle = theMap().project(placeOf(markersOf('map-vehicle')[0]!));
    // Half the pickup's disc and half the vehicle.
    expect(Math.hypot(vehicle.x - pickup.x, vehicle.y - pickup.y)).toBeGreaterThanOrEqual(39 / 2 + 44 / 2);
    // It drove east: it is behind, to the west.
    expect(vehicle.x).toBeLessThan(pickup.x);
  });
});

describe('the camera', () => {
  const inView = (point: Point) => {
    const { x, y } = theMap().project(place(point) as [number, number]);
    return x > 0 && x < mapSize.width && y > 0 && y < mapSize.height;
  };
  const recenter = () => queryAllButtons(tr('map.recenter', { ns: 'web' })).filter((b) => !b.closest('[hidden]'));

  it('shows the driver and the pickup, and then the driver and the destination', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    expect([WEST, PICKUP].every(inView)).toBe(true);
    expect(theMap().moves.at(-1)!.options.duration).toBe(0);
    await change({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    expect([PICKUP, DROPOFF].every(inView)).toBe(true);
    expect(inView(WEST)).toBe(false);
  });

  it('shows the whole line, also a street that goes round outside the box of its ends', async () => {
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    expect(inView({ lat: 23.16, lng: -82.37 })).toBe(false);
    await answer(asked(PICKUP, DROPOFF), { lat: 23.16, lng: -82.37 });
    expect(inView({ lat: 23.16, lng: -82.37 })).toBe(true);
  });

  it('stays where the rider leaves it, and the button gives it back', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    expect(recenter()).toEqual([]);
    await act(async () => theMap().moveByHand({ center: place(DROPOFF) as [number, number], zoom: 17 }));
    const moves = theMap().moves.length;
    await change(driverAt({ lat: LAT, lng: -82.385 }));
    expect(theMap().moves).toHaveLength(moves);
    await press(recenter()[0]!);
    expect([{ lat: LAT, lng: -82.385 }, PICKUP].every(inView)).toBe(true);
    expect(recenter()).toEqual([]);
  });
});

describe('on a phone, under the header and the sheet', () => {
  /** Top and height of each part of the page, by its class. */
  let boxes: Record<string, [number, number]>;
  beforeEach(() => {
    Object.assign(mapSize, { width: 390, height: 780 });
    boxes = { 'map-frame': [0, 780], 'track-map-hero': [0, 780], 'header-glass': [0, 69], 'track-panel': [429, 351], 'track-eta-badge': [377, 36] };
    vi.stubGlobal('innerHeight', 780);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const found = Object.keys(boxes).find((name) => this.classList.contains(name));
      const [top, height] = found ? boxes[found]! : [0, 0];
      return { top, height, bottom: top + height, left: 0, right: 390, width: 390, x: 0, y: top, toJSON: () => ({}) };
    });
  });

  function Page({ inPanel }: { inPanel?: ReactNode }) {
    return (
      <>
        <header className="header-glass" />
        <div className="track-layout">
          <div className="track-map-hero">
            <Ride rideStatus="driver_en_route" {...driverAt(WEST)} />
            <div className="track-eta-badge" data-covers-map />
          </div>
          <div className="track-panel">{inPanel}</div>
        </div>
      </>
    );
  }
  /** Between the header and whatever is over the sheet. */
  const shows = (point: Point, [top, bottom]: [number, number]) => {
    const { y } = theMap().project(place(point) as [number, number]);
    return y > top && y < bottom;
  };
  const hero = () => document.querySelector<HTMLElement>('.track-map-hero')!;
  const drag = async (sheetTop: number) => {
    boxes['track-panel'] = [sheetTop, 780 - sheetTop];
    boxes['track-eta-badge'] = [sheetTop - 52, 36];
    await layoutChanged();
    await advance(200);
  };

  it('the driver and the pickup are in the part that shows, also after the sheet is dragged', async () => {
    vi.useFakeTimers();
    await renderScreen(Page);
    await finishStyle();
    expect([WEST, PICKUP].every((p) => shows(p, [69, 377]))).toBe(true);
    // The bars of the page and the buttons of the map go over the sheet.
    expect(hero().style.getPropertyValue('--map-sheet')).toBe('351px');
    expect(document.querySelector<HTMLElement>('.map-frame')!.style.getPropertyValue('--map-covered-bottom')).toBe('403px');
    await drag(312);
    expect([WEST, PICKUP].every((p) => shows(p, [69, 260]))).toBe(true);
    expect(hero().style.getPropertyValue('--map-sheet')).toBe('468px');
  });

  it('with the sheet all the way up the camera stays, and the bars of the page hide', async () => {
    vi.useFakeTimers();
    await renderScreen(Page);
    await finishStyle();
    const moves = theMap().moves.length;
    await drag(78);
    expect(theMap().moves).toHaveLength(moves);
    expect(hero().classList.contains('track-map-hero--covered')).toBe(true);
    await drag(429);
    expect(hero().classList.contains('track-map-hero--covered')).toBe(false);
    expect([WEST, PICKUP].every((p) => shows(p, [69, 377]))).toBe(true);
  });

  // The SOS comes with the driver, in the corner of the zoom buttons: it was drawn on top of them.
  it('the buttons of the map and what it shows go under the SOS, from when there is one until it goes', async () => {
    vi.useFakeTimers();
    boxes['track-sos'] = [80, 48];
    let setDriver: (there: boolean) => void;
    await renderScreen(function WithSos() {
      const [there, set] = useState(false);
      setDriver = set;
      return (
        <Page inPanel={<SosButton available={there} ride={{ id: 'r1' } as RideWithDriver} userId="u1" driverLocation={null} onOutcome={() => {}} />} />
      );
    });
    await finishStyle();
    const top = () => document.querySelector<HTMLElement>('.map-frame')!.style.getPropertyValue('--map-covered-top');
    expect(top()).toBe('69px');
    await act(async () => setDriver(true));
    await advance(200);
    expect(top()).toBe('128px');
    expect([WEST, PICKUP].every((p) => shows(p, [128, 377]))).toBe(true);
    await act(async () => setDriver(false));
    await advance(200);
    expect(top()).toBe('69px');
  });
});

describe('the ride in words', () => {
  it('says where the driver is and how long they take, and the map points to it', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST), etaMinutes: 4 });
    expect(words()).toBe('El conductor está a 1.0 km de la recogida, al oeste. Llega en unos 4 min.');
    const canvas = theMap().getCanvas();
    expect(canvas.getAttribute('aria-label')).toBe('Mapa del viaje');
    expect(document.getElementById(canvas.getAttribute('aria-describedby')!)!.textContent).toBe(words());
  });

  it('is said again every 20 seconds, and at once when the ride changes', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST), etaMinutes: null });
    // What is there when the page opens is not read out loud: the first change is.
    await change(driverAt({ lat: LAT, lng: -82.3885 }));
    const said = 'El conductor está a 850 m de la recogida, al oeste.';
    expect(words()).toBe(said);
    await change(driverAt({ lat: LAT, lng: -82.385 }));
    await advance(5000);
    expect(words()).toBe(said);
    await advance(16_000);
    expect(words()).toBe('El conductor está a 500 m de la recogida, al oeste.');
    await change({ rideStatus: 'arrived_at_pickup', ...driverAt(PICKUP) });
    expect(words()).toBe('El conductor está en la recogida.');
  });

  it('names the pins and the zoom buttons in the language of the page', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    const names = () => [...document.querySelectorAll('.mapboxgl-marker, .mapboxgl-ctrl button')].map((el) => el.getAttribute('aria-label'));
    expect(names()).toEqual(expect.arrayContaining(['Recogida', 'Destino', 'Conductor', 'Acercar el mapa', 'Alejar el mapa']));
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(names()).toEqual(expect.arrayContaining(['Pickup', 'Destination', 'Driver', 'Zoom in on the map', 'Zoom out of the map']));
    expect(names().join()).not.toMatch(/Recogida|Conductor|mapa/);
  });
});

describe('while there is no map', () => {
  const loading = () => tr('web.loading_map', { ns: 'web' });
  const failed = () => tr('map.failed', { ns: 'web' });
  const slow = () => tr('map.slow', { ns: 'web' });
  const ride = { rideStatus: 'driver_en_route', ...driverAt(WEST) };

  it('says it is loading until its style is there', async () => {
    await renderScreen(Ride, ride);
    expect(screenText()).toContain(loading());
    // The ride in words does not wait for it.
    expect(words()).toContain('de la recogida, al oeste');
    await finishStyle();
    expect(screenText()).not.toContain(loading());
  });

  it('without a connection it says so, and the button asks again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderScreen(Ride, ride);
    await onMap('error', { error: new Error('Failed to fetch') });
    expect(screenText()).toContain(failed());
    await press(getButton(tr('retry', { ns: 'common' })));
    expect(theMap().styles).toHaveLength(2);
    expect(screenText()).toContain(loading());
    await finishStyle();
    expect(screenText()).not.toContain(failed());
    expect(markersOf('map-pickup')).toHaveLength(1);
  });

  it('comes by itself when the connection is back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderScreen(Ride, ride);
    await onMap('error', { error: new Error('Failed to fetch') });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(theMap().styles).toHaveLength(2);
  });

  it('after 10 seconds it says that it is slow', async () => {
    vi.useFakeTimers();
    await renderScreen(Ride, ride);
    await advance(9000);
    expect(screenText()).toContain(loading());
    await advance(1500);
    expect(screenText()).toContain(slow());
    await finishStyle();
    expect(screenText()).not.toContain(slow());
  });

  it('a tile that fails later is a hole in the map, not the end of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await openRide(ride);
    await onMap('error', { error: new Error('Could not load tile') });
    expect(screenText()).not.toContain(failed());
    expect(queryAllButtons(tr('retry', { ns: 'common' }))).toEqual([]);
  });

  it('a browser that cannot draw maps gets the notice, and the ride in words', async () => {
    gl.supported = false;
    await renderScreen(Ride, ride);
    expect(screenText()).toContain(tr('map_unavailable.browser', { ns: 'web' }));
    expect(words()).toContain('de la recogida, al oeste');
    // No route is paid for when nobody can see it.
    expect(routes.requests).toEqual([]);
  });

  it('a ride whose points are not there yet waits for them', async () => {
    await renderScreen(Ride, { ...ride, pickupLat: 0, pickupLng: 0 });
    expect(gl.maps).toEqual([]);
    expect(screenText()).toContain(loading());
    await change({ pickupLat: PICKUP.lat, pickupLng: PICKUP.lng });
    expect(gl.maps).toHaveLength(1);
  });
});

// Found by the review of this work, each with the real mapbox-gl (TG-8).
describe('what a ride does to its map', () => {
  /** Out along the street to a stop, and back past the pickup to the destination. */
  const STOP: Point = { lat: LAT, lng: -82.36 };
  const HOME: Point = { lat: LAT, lng: -82.385 };
  const waypoints = [{ latitude: STOP.lat, longitude: STOP.lng, address: 'Parada' }] as never;

  it.each(['triciclo', 'moto_deportiva'])('goes away with a %s on it, and the page stays', async (vehicleType) => {
    let end = () => undefined as void;
    function Page() {
      const [ended, setEnded] = useState(false);
      end = () => setEnded(true);
      return ended ? <p>El viaje terminó</p> : <Ride rideStatus="in_progress" vehicleType={vehicleType} {...driverAt(PICKUP)} />;
    }
    const warned = vi.spyOn(console, 'warn');
    await renderScreen(Page);
    await finishStyle();
    await finishImages();
    const map = theMap();
    await act(async () => end());
    expect(screenText()).toBe('El viaje terminó');
    expect(map.removed).toBe(true);
    expect(warned).not.toHaveBeenCalled();
  });

  it('a turned phone is not the hand of the rider: the camera goes on following', async () => {
    await openRide({ rideStatus: 'driver_en_route', ...driverAt(WEST) });
    vi.useFakeTimers();
    // The window says it first, and the box of the map after.
    Object.assign(mapSize, { width: 780, height: 390 });
    await act(async () => window.dispatchEvent(new Event('resize')));
    await layoutChanged();
    await advance(200);
    expect(document.querySelector('.map-recenter')!.hasAttribute('hidden')).toBe(true);
    const moves = theMap().moves.length;
    await change(driverAt({ lat: LAT, lng: -82.42 }));
    expect(theMap().moves.length).toBeGreaterThan(moves);
  });

  it('on the way back from a stop by the same street, the distance left goes down', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'in_progress', dropoffLat: HOME.lat, dropoffLng: HOME.lng, waypoints, ...driverAt(PICKUP) });
    await answer(asked(PICKUP, HOME), STOP);
    const left: number[] = [];
    for (const lng of [-82.37, -82.361, -82.3601, -82.365, -82.37, -82.375, -82.38, -82.384]) {
      await change(driverAt({ lat: LAT, lng }));
      await advance(20_000);
      const [, amount, unit] = /([\d.,]+)\s*(km|m)\b/.exec(words())!;
      left.push(Number(amount!.replace(',', '.')) * (unit === 'km' ? 1000 : 1));
    }
    expect(left).toEqual([...left].sort((a, b) => b - a));
    expect(left.at(-1)).toBeLessThan(200);
  });

  it('a stop added on a bad connection enters the line when the router answers', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await answer(asked(PICKUP, DROPOFF));
    const added = [{ latitude: NORTH.lat, longitude: NORTH.lng, address: 'Parada' }] as never;
    await change({ waypoints: added });
    const failed = routes.requests.at(-1)!;
    expect(failed.through).toHaveLength(3);
    await act(async () => failed.answer(null));
    await advance(11_000);
    await change(driverAt({ lat: LAT, lng: -82.3795 }));
    const again = routes.requests.at(-1)!;
    expect(again).not.toBe(failed);
    expect(again.through).toHaveLength(3);
    await answer(again, NORTH);
    expect(lineOn('route')).toContainEqual(place(NORTH));
    // And that is the last time.
    const count = routes.requests.length;
    await advance(30_000);
    await change(driverAt({ lat: LAT, lng: -82.3794 }));
    expect(routes.requests).toHaveLength(count);
  });

  describe('a stop added while the driver waits', () => {
    const added = [{ latitude: NORTH.lat, longitude: NORTH.lng, address: 'Parada' }] as never;
    const metresLeft = () => {
      const [, amount, unit] = /([\d.,]+)\s*(km|m)\b/.exec(words())!;
      return Number(amount!.replace(',', '.')) * (unit === 'km' ? 1000 : 1);
    };
    const addIt = async () => {
      vi.useFakeTimers();
      await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
      await answer(asked(PICKUP, DROPOFF));
      await advance(20_000);
      const before = metresLeft();
      await change({ waypoints: added });
      return before;
    };

    it('is on the line and in the distance at once, and its route comes without the driver moving', async () => {
      const before = await addIt();
      // The old route does not go by it: straight, until there is another.
      expect(lineOn('route')).toEqual([PICKUP, NORTH, DROPOFF].map(place));
      await act(async () => routes.requests.at(-1)!.answer(null));
      await advance(9_000);
      expect(lineOn('route')).toEqual([PICKUP, NORTH, DROPOFF].map(place));
      expect(metresLeft()).toBeGreaterThan(before + 800);
      const failed = routes.requests.length;
      await advance(1_500);
      expect(routes.requests).toHaveLength(failed + 1);
      expect(routes.requests.at(-1)!.through).toHaveLength(3);
      const corner = { lat: PICKUP.lat, lng: NORTH.lng };
      await answer(routes.requests.at(-1)!, corner, NORTH, corner);
      expect(lineOn('route')).toContainEqual(place(corner));
      const straight = metresLeft();
      await advance(60_000);
      expect(metresLeft()).toBeGreaterThanOrEqual(straight);
      expect(metresLeft()).toBeGreaterThan(4_000);
      // And that is the last time.
      expect(routes.requests).toHaveLength(failed + 1);
    });

    it('its route is asked for again when the router never answers', async () => {
      await addIt();
      const count = routes.requests.length;
      await advance(19_000);
      expect(routes.requests).toHaveLength(count);
      await advance(1_500);
      expect(routes.requests).toHaveLength(count + 1);
    });

    it('a router that is down is asked less and less, and no more when the trip ends or the stop goes', async () => {
      await addIt();
      const count = routes.requests.length;
      const isDown = async (ms: number) => {
        for (let waited = 0; waited < ms; waited += 1_000) {
          await act(async () => routes.requests.forEach((r) => r.answer(null)));
          await advance(1_000);
        }
      };
      await isDown(10 * 60_000);
      // 10, 20, 40 and then every 80 s.
      expect(routes.requests.length - count).toBeGreaterThanOrEqual(8);
      expect(routes.requests.length - count).toBeLessThanOrEqual(11);
      await change({ waypoints: [] as never });
      await answer(routes.requests.at(-1)!);
      expect(lineOn('route')).toEqual([PICKUP, DROPOFF].map(place));
      const now = routes.requests.length;
      await advance(5 * 60_000);
      expect(routes.requests).toHaveLength(now);
      await change({ waypoints: added });
      await change({ rideStatus: 'completed' });
      const ended = routes.requests.length;
      await advance(5 * 60_000);
      expect(routes.requests).toHaveLength(ended);
    });
  });

  it('a driver who waits does not write the line again each time the map moves', async () => {
    vi.useFakeTimers();
    await openRide({ rideStatus: 'in_progress', ...driverAt(PICKUP) });
    await answer(asked(PICKUP, DROPOFF));
    await advance(5_000);
    const before = theMap().sources.route!.data;
    for (let i = 0; i < 20; i++) await onMap('move');
    expect(theMap().sources.route!.data).toBe(before);
  });

  it.each([[undefined, false], [true, true]])('inPage %s: two fingers to move it, %s', async (inPage, cooperative) => {
    await openRide({ rideStatus: 'completed', inPage });
    expect(theMap().cooperative).toBe(cooperative);
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(document.querySelector('.mapboxgl-touch-pan-blocker')!.textContent).toBe('Use two fingers to move the map');
  });
});

describe('a ride across the bay (TG-89)', () => {
  const EAST = routePlace('habana-del-este');
  const CITY = routePlace('vedado');
  const ends = { pickupLat: EAST.lat, pickupLng: EAST.lng, dropoffLat: CITY.lat, dropoffLng: CITY.lng };
  /** South of the water: only the way round goes there. */
  const goesRound = () => lineOn('route').some((point) => point[1]! < 23.121);
  const reply = (request: (typeof routes.requests)[number], path: string) =>
    act(async () => request.answer(routeFixture('habana-del-este', 'vedado', path)));

  beforeEach(() => {
    resetVehicleRoutes();
    installFakeSupabase().onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  });
  afterEach(() => resetVehicleRoutes());

  it.each([['searching', {}], ['in_progress', driverAt(EAST)]] as const)(
    '%s: a tricycle goes round it',
    async (rideStatus, driver) => {
      await openRide({ ...ends, ...driver, rideStatus, service: 'triciclo_basico' });
      await reply(asked(EAST, CITY), 'today');
      await vi.waitFor(() => expect(asked(EAST, CITY).through.length).toBeGreaterThan(2));
      await reply(asked(EAST, CITY), 'allowed');
      await vi.waitFor(() => expect(goesRound()).toBe(true));
    },
  );

  it('a car goes through the tunnel, and nobody asks for another route', async () => {
    await openRide({ ...ends, rideStatus: 'searching', service: 'auto_standard' });
    await reply(asked(EAST, CITY), 'today');
    expect(lineOn('route').length).toBeGreaterThan(2);
    expect(goesRound()).toBe(false);
    expect(routes.requests).toHaveLength(1);
  });
});
