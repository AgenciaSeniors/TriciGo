// @vitest-environment jsdom
// ============================================================
// The passenger's trip progress on a route to a stop and back the same street, and on a
// live route fetched again from where the driver is (TG-78 follow-up).
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GeoPoint } from '@tricigo/utils';
import { useTripProgress } from '../useTripProgress';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAT = 23.13;
const at = (lng: number): GeoPoint => ({ latitude: LAT, longitude: lng });
// To a stop at -82.378 and back along the same street: ≈ 409.6 m.
const OUT_AND_BACK: GeoPoint[] = [at(-82.38), at(-82.379), at(-82.378), at(-82.379), at(-82.38)];

let latest: ReturnType<typeof useTripProgress> | null = null;
function Probe(props: { driver: GeoPoint; route: GeoPoint[]; total: number }) {
  latest = useTripProgress({
    driverLocation: props.driver,
    routeCoordinates: props.route,
    totalDistanceM: props.total,
    etaMinutes: 10,
    rideStatus: 'in_progress',
  });
  return null;
}

let root: Root;
let now = 1_000_000;
beforeEach(() => {
  latest = null;
  now = 1_000_000;
  // The hook recalculates at most every 5 s.
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

function drive(driver: GeoPoint, route: GeoPoint[], total: number) {
  now += 6_000;
  act(() => root.render(React.createElement(Probe, { driver, route, total })));
  return latest!;
}

describe('passenger trip progress', () => {
  it('on the way back from a stop, what is left keeps going down', () => {
    for (const lng of [-82.3795, -82.379, -82.3785, -82.378]) drive(at(lng), OUT_AND_BACK, 409.6);
    expect(latest!.distanceRemainingM).toBeGreaterThan(195);
    expect(latest!.distanceRemainingM).toBeLessThan(215);

    drive(at(-82.3785), OUT_AND_BACK, 409.6);
    expect(latest!.distanceRemainingM).toBeGreaterThan(140);
    expect(latest!.distanceRemainingM).toBeLessThan(165);

    drive(at(-82.3795), OUT_AND_BACK, 409.6);
    expect(latest!.distanceRemainingM).toBeLessThan(60);
    expect(latest!.progressPercent).toBeGreaterThan(85);
  });

  it('on a live route from where the driver is, what is left is that route, not the planned total', () => {
    const live: GeoPoint[] = [at(-82.38), at(-82.379), at(-82.378)];
    drive(at(-82.38), live, 3000);
    expect(latest!.distanceRemainingM).toBeGreaterThan(200);
    expect(latest!.distanceRemainingM).toBeLessThan(210);
    expect(latest!.progressPercent).toBeGreaterThan(90);
  });

  it('a new route starts over: the last position on the old one does not carry', () => {
    for (const lng of [-82.3795, -82.379, -82.3785, -82.378, -82.3785]) drive(at(lng), OUT_AND_BACK, 3000);
    // Fetched again from where the driver is, to the end.
    const live: GeoPoint[] = [at(-82.3785), at(-82.379), at(-82.38)];
    drive(at(-82.3785), live, 3000);
    expect(latest!.distanceRemainingM).toBeGreaterThan(145);
    expect(latest!.distanceRemainingM).toBeLessThan(160);
  });
});
