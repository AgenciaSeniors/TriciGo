// ============================================================
// The in-app navigation follows the trip's step, and its numbers follow the driver (TG-108).
//
// The real useInAppNavigation and useTripAutoNavigation; only the route service is a stand-in
// (a straight 1.1 km route north, in two steps). Before TG-108:
//   - the banner added up the steps from the current one, so inside a step its distance never
//     moved ("Inicia el recorrido · 471 m · 2 min" for 15 minutes);
//   - the pickup navigation outlived its leg: once the trip was on, the trip navigation did not
//     start because a navigation was "already running", and the banner kept the pickup route
//     through the whole trip and at the destination.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React, { useState } from 'react';
import { act } from 'react';
import { Text } from 'react-native';
import type { GeoPoint, NavigationRouteResult } from '@tricigo/utils';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));

const routeService = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@tricigo/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/utils')>();
  return { ...actual, fetchNavigationRoute: routeService.fetch };
});

import { useInAppNavigation } from '@/hooks/useInAppNavigation';
import { useTripAutoNavigation } from '@/hooks/useTripAutoNavigation';

const A = { latitude: 23.13, longitude: -82.36 };
const M = { latitude: 23.135, longitude: -82.36 };
const B = { latitude: 23.14, longitude: -82.36 };
const C = { latitude: 23.15, longitude: -82.37 };

/** A straight route from `from` to `to`, with a turn halfway. */
function route(from: GeoPoint, to: GeoPoint): NavigationRouteResult {
  const mid = { latitude: (from.latitude + to.latitude) / 2, longitude: (from.longitude + to.longitude) / 2 };
  const half = 556;
  return {
    distance_m: half * 2,
    duration_s: 200,
    coordinates: [[from.latitude, from.longitude], [mid.latitude, mid.longitude], [to.latitude, to.longitude]],
    steps: [
      { distance_m: half, duration_s: 100, name: 'Calle N', maneuver_type: 'depart', maneuver_modifier: '', maneuver_location: [from.latitude, from.longitude], geometry: [] },
      { distance_m: half, duration_s: 100, name: 'Calle 23', maneuver_type: 'turn', maneuver_modifier: 'right', maneuver_location: [mid.latitude, mid.longitude], geometry: [] },
      { distance_m: 0, duration_s: 0, name: '', maneuver_type: 'arrive', maneuver_modifier: '', maneuver_location: [to.latitude, to.longitude], geometry: [] },
    ],
  } as unknown as NavigationRouteResult;
}

let setDriver: (p: GeoPoint) => void = () => {};
let setStatus: (s: string) => void = () => {};

function NavProbe() {
  const [driver, setD] = useState<GeoPoint>(A);
  const [status, setS] = useState('driver_en_route');
  setDriver = setD;
  setStatus = setS;
  const nav = useInAppNavigation(driver, false);
  useTripAutoNavigation({
    rideId: 'ride-1',
    status,
    pickupLocation: B,
    dropoffLocation: C,
    pendingWaypoints: [],
    driverLocation: driver,
    inAppNav: nav,
  });
  return <Text>{`nav=${nav.isNavigating ? 'on' : 'off'} rem=${nav.remainingDistance_m} next=${nav.toNextManeuver_m}`}</Text>;
}

/** Where the last route was asked to go. */
const lastTarget = () => routeService.fetch.mock.calls.at(-1)?.[1];

beforeEach(() => {
  routeService.fetch.mockReset();
  routeService.fetch.mockImplementation(async (from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
    route({ latitude: from.lat, longitude: from.lng }, { latitude: to.lat, longitude: to.lng }));
});

describe('in-app navigation', () => {
  it('measures what is left from where the driver is, inside a step', async () => {
    await renderScreen(NavProbe);
    await waitFor(() => expect(screenText()).toContain('nav=on'));
    expect(lastTarget()).toEqual({ lat: B.latitude, lng: B.longitude });
    expect(screenText()).toContain('rem=1112');

    // A quarter of the way, still on the first step.
    await act(async () => { setDriver({ latitude: 23.1325, longitude: -82.36 }); });
    await waitFor(() => expect(screenText()).toMatch(/rem=8[34]\d/));
    expect(screenText()).toMatch(/next=2[78]\d/);
  });

  it('drops the pickup route at the pickup, and guides to the destination once the trip is on', async () => {
    await renderScreen(NavProbe);
    await waitFor(() => expect(screenText()).toContain('nav=on'));
    expect(lastTarget()).toEqual({ lat: B.latitude, lng: B.longitude });

    await act(async () => { setDriver(M); setStatus('arrived_at_pickup'); });
    await waitFor(() => expect(screenText()).toContain('nav=off'));

    await act(async () => { setStatus('in_progress'); });
    await waitFor(() => expect(lastTarget()).toEqual({ lat: C.latitude, lng: C.longitude }));
    await waitFor(() => expect(screenText()).toContain('nav=on'));
  });

  it('switches from the pickup route to the destination when the trip starts without a stop in between', async () => {
    await renderScreen(NavProbe);
    await waitFor(() => expect(screenText()).toContain('nav=on'));
    expect(lastTarget()).toEqual({ lat: B.latitude, lng: B.longitude });

    await act(async () => { setStatus('in_progress'); });
    await waitFor(() => expect(lastTarget()).toEqual({ lat: C.latitude, lng: C.longitude }));
    await waitFor(() => expect(screenText()).toContain('nav=on'));
  });

  it('stops guiding at the destination', async () => {
    await renderScreen(NavProbe);
    await act(async () => { setStatus('in_progress'); });
    await waitFor(() => expect(lastTarget()).toEqual({ lat: C.latitude, lng: C.longitude }));
    await waitFor(() => expect(screenText()).toContain('nav=on'));

    await act(async () => { setStatus('arrived_at_destination'); });
    await waitFor(() => expect(screenText()).toContain('nav=off'));
  });
});
