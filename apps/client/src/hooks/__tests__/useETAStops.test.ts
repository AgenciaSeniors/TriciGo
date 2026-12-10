// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// TG-87: the minutes to the dropoff go through the stops the driver has not
// left yet. Measured straight to the dropoff, a trip through a stop showed
// the direct trip's minutes.

const routes = vi.hoisted(() => ({
  direct: vi.fn(async () => ({ duration_s: 10 * 60, distance_m: 4_400, coordinates: [] as [number, number][] })),
  viaStops: vi.fn(async () => ({ duration_s: 14 * 60, distance_m: 5_500, coordinates: [] as [number, number][] })),
}));

vi.mock('@tricigo/utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/utils')>();
  return { ...real, fetchRoute: routes.direct, fetchMultiStopRoute: routes.viaStops };
});

import { useETA } from '../useETA';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const driver = { latitude: 23.1353, longitude: -82.3597 };
const pickup = { latitude: 23.1352, longitude: -82.3596 };
const stop = { latitude: 23.137, longitude: -82.359 };
const dropoff = { latitude: 23.1434, longitude: -82.3808 };

let latest: ReturnType<typeof useETA> | null = null;
function Probe(props: { rideStatus: string; pendingStops: typeof stop[] }) {
  latest = useETA({
    driverLocation: driver,
    pickupLocation: pickup,
    dropoffLocation: dropoff,
    rideStatus: props.rideStatus,
    pendingStops: props.pendingStops,
  });
  return null;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  routes.direct.mockClear();
  routes.viaStops.mockClear();
  latest = null;
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});

async function render(props: { rideStatus: string; pendingStops: typeof stop[] }) {
  await act(async () => {
    root.render(React.createElement(Probe, props));
    await Promise.resolve();
  });
}

describe('useETA with stops ahead', () => {
  it('measures the trip to the dropoff through the stops still ahead', async () => {
    await render({ rideStatus: 'in_progress', pendingStops: [stop] });

    expect(routes.viaStops).toHaveBeenCalledWith([
      { lat: driver.latitude, lng: driver.longitude },
      { lat: stop.latitude, lng: stop.longitude },
      { lat: dropoff.latitude, lng: dropoff.longitude },
    ]);
    expect(routes.direct).not.toHaveBeenCalled();
    expect(latest?.etaMinutes).toBe(14);
    expect(latest?.distanceRemainingM).toBe(5_500);
  });

  it('measures again, straight to the dropoff, once the driver left the last stop', async () => {
    await render({ rideStatus: 'in_progress', pendingStops: [stop] });
    expect(latest?.etaMinutes).toBe(14);

    // Inside the 30 s throttle and without moving: only the stops changed.
    await render({ rideStatus: 'in_progress', pendingStops: [] });

    expect(routes.direct).toHaveBeenCalledTimes(1);
    expect(latest?.etaMinutes).toBe(10);
  });

  it('the stops never count on the way to the pickup', async () => {
    await render({ rideStatus: 'driver_en_route', pendingStops: [stop] });

    expect(routes.viaStops).not.toHaveBeenCalled();
    expect(routes.direct).toHaveBeenCalledWith(
      { lat: driver.latitude, lng: driver.longitude },
      { lat: pickup.latitude, lng: pickup.longitude },
    );
  });

  it('without a route, the guess goes through the stops too', async () => {
    routes.viaStops.mockResolvedValueOnce(null as never);
    await render({ rideStatus: 'in_progress', pendingStops: [stop] });
    const viaStops = latest?.etaMinutes ?? 0;

    routes.direct.mockResolvedValueOnce(null as never);
    await render({ rideStatus: 'in_progress', pendingStops: [] });
    const direct = latest?.etaMinutes ?? 0;

    expect(viaStops).toBeGreaterThan(direct);
  });
});
