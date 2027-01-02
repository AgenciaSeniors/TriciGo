// ============================================================
// The routes of the live trip survive a change of theme (TG-125).
//
// A new theme is a new map style, and while it downloads the map has no sources.
// A route that arrives in that moment, or one that ends, has to be right when
// the style is there: the first live route was lost, and the driver's way to the
// pickup came back after the trip had started.
//
// The real component and lib/mapAppearance, with a map whose styles load when
// the test says so and routes that answer when the test says so.
// ============================================================

import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Point = { lat: number; lng: number };
const routes = vi.hoisted(() => ({
  requests: [] as { from: { lat: number; lng: number }; to: { lat: number; lng: number }; answer: (r: unknown) => void }[],
}));

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: (from: never, to: never) => new Promise((answer) => { routes.requests.push({ from, to, answer }); }),
}));

import TrackingMap from '@/app/track/TrackingMap';
import { setThemePreference } from '@/lib/webTheme';
import { MAP_STYLE_FIRST_LABEL_LAYER_ID } from '@tricigo/utils';
import { DRIVER_GLOW_LAYER_ID, DRIVER_GLOW_SOURCE_ID, driverGlowFeature } from '@/lib/driverMarkerGlow';
import { finishImages, finishStyle, gl, lineOn, resetMapbox, theMap } from './support/fakeMapbox';

const PICKUP = { lat: 23.1352, lng: -82.3597 };
const DROPOFF = { lat: 23.1436, lng: -82.3815 };
const DRIVER = { lat: 23.125, lng: -82.35 };

let setStatus: (status: string) => void;
let setDriver: (driver: { lat: number; lng: number; heading: number }) => void;

function Trip({ status, vehicleType }: { status: string; vehicleType?: string }) {
  const [rideStatus, set] = useState(status);
  const [driver, moveDriver] = useState({ ...DRIVER, heading: 90 });
  setStatus = set;
  setDriver = moveDriver;
  return (
    <TrackingMap
      pickupLat={PICKUP.lat} pickupLng={PICKUP.lng} dropoffLat={DROPOFF.lat} dropoffLng={DROPOFF.lng}
      driverLat={driver.lat} driverLng={driver.lng} driverHeading={driver.heading} vehicleType={vehicleType} rideStatus={rideStatus}
    />
  );
}

const changeTheme = () => act(async () => setThemePreference('dark'));
const requestTo = (to: Point, from: Point) =>
  routes.requests.filter((r) => r.to.lat === to.lat && r.from.lat === from.lat);
const answer = (request: (typeof routes.requests)[number] | undefined, middle: [number, number]) => act(async () => {
  request!.answer({ coordinates: [[request!.from.lat, request!.from.lng], middle, [request!.to.lat, request!.to.lng]], distance_m: 3000, duration_s: 600 });
});

async function openTrip(status: string, vehicleType?: string) {
  await renderScreen(Trip, { status, vehicleType });
  await finishStyle();
}

beforeEach(() => {
  resetMapbox();
  routes.requests = [];
  setThemePreference('light');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setThemePreference('system');
});

it('the first live route that arrives while the style downloads is drawn with it', async () => {
  await openTrip('in_progress');
  const [live] = requestTo(DROPOFF, DRIVER);
  await changeTheme();
  expect(theMap().sources).toEqual({});
  await answer(live, [23.13, -82.36]);
  await finishStyle();
  expect(lineOn('route')).toContainEqual([-82.36, 23.13]);
  expect(theMap().layers.map((l) => l.id)).toEqual(expect.arrayContaining(['route-casing', 'route-line', 'approach-route-casing', 'approach-route-line']));
  // It was kept, not asked for again.
  expect(routes.requests).toHaveLength(1);
});

it("the driver's way to the pickup does not come back if the trip started meanwhile", async () => {
  await openTrip('accepted');
  await answer(requestTo(PICKUP, DRIVER)[0], [23.13, -82.355]);
  expect(lineOn('approach-route')).toHaveLength(3);
  await changeTheme();
  await act(async () => setStatus('in_progress'));
  await finishStyle();
  expect(lineOn('approach-route')).toEqual([]);
});

it('the way to the pickup and the trip that arrive while the style downloads are drawn with it', async () => {
  await openTrip('accepted');
  await changeTheme();
  await answer(requestTo(PICKUP, DRIVER)[0], [23.13, -82.355]);
  await answer(requestTo(DROPOFF, PICKUP)[0], [23.14, -82.37]);
  await finishStyle();
  expect(lineOn('approach-route')).toContainEqual([-82.355, 23.13]);
  expect(lineOn('route')).toContainEqual([-82.37, 23.14]);
  expect(routes.requests).toHaveLength(2);
});

it('routes already drawn stay after the change', async () => {
  await openTrip('accepted');
  await answer(requestTo(PICKUP, DRIVER)[0], [23.13, -82.355]);
  await answer(requestTo(DROPOFF, PICKUP)[0], [23.14, -82.37]);
  await changeTheme();
  await finishStyle();
  expect(lineOn('approach-route')).toContainEqual([-82.355, 23.13]);
  expect(lineOn('route')).toContainEqual([-82.37, 23.14]);
});

describe('the glow of the Moto Deportiva (TG-66)', () => {
  const loadImages = () => finishImages();
  const order = () => theMap().layers.map((l) => l.id);

  it('comes back under the street names, where the moto waits', async () => {
    await openTrip('arrived_at_pickup', 'moto_deportiva');
    await loadImages();
    const before = order();
    expect(before.indexOf(DRIVER_GLOW_LAYER_ID)).toBeLessThan(before.indexOf(MAP_STYLE_FIRST_LABEL_LAYER_ID));
    expect(theMap().sources[DRIVER_GLOW_SOURCE_ID]!.data).toEqual(driverGlowFeature(DRIVER.lng, DRIVER.lat, 90));

    await changeTheme();
    await finishStyle();
    await loadImages();
    expect(order()).toEqual(before);
    expect(theMap().sources[DRIVER_GLOW_SOURCE_ID]!.data).toEqual(driverGlowFeature(DRIVER.lng, DRIVER.lat, 90));
  });

  it('is at the last position when the moto moved while the style downloaded', async () => {
    // Reduced motion: the marker jumps instead of gliding.
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
    await openTrip('in_progress', 'moto_deportiva');
    await loadImages();
    await changeTheme();
    await act(async () => setDriver({ lat: 23.13, lng: -82.36, heading: 45 }));
    await finishStyle();
    await loadImages();
    expect(order()).toContain(DRIVER_GLOW_LAYER_ID);
    expect(theMap().sources[DRIVER_GLOW_SOURCE_ID]!.data).toEqual(driverGlowFeature(-82.36, 23.13, 45));
  });

  it('is not added to another vehicle', async () => {
    await openTrip('in_progress', 'moto');
    await changeTheme();
    await finishStyle();
    expect(gl.imageLoads).toEqual([]);
    expect(theMap().sources[DRIVER_GLOW_SOURCE_ID]).toBeUndefined();
  });
});

it.each([['accepted', 'approach-route', PICKUP], ['in_progress', 'route', DROPOFF]] as const)(
  '%s: a route that answers after the driver moved is drawn, and asked for once (TG-89)',
  async (status, source, target) => {
    await openTrip(status);
    for (const i of [1, 2, 3]) await act(async () => setDriver({ ...DRIVER, lat: DRIVER.lat + i / 10_000, heading: 90 }));
    const live = routes.requests.filter((r) => r.to.lat === target.lat && r.from.lng === DRIVER.lng);
    expect(live).toHaveLength(1);
    await answer(live[0], [23.13, -82.36]);
    expect(lineOn(source)).toContainEqual([-82.36, 23.13]);
  },
);
