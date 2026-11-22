// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Cross-review R1-01 (round 6): when the destination changes, a late answer for
// the old destination must not overwrite the new ETA.

type Pending = { resolve: (v: { duration_s: number; distance_m: number } | null) => void };
const pending: Pending[] = [];

vi.mock('@tricigo/utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...real,
    fetchRoute: vi.fn(() => new Promise((resolve) => pending.push({ resolve }))),
  };
});

import { useETA } from '../useETA';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const driver = { latitude: 23.1353, longitude: -82.3597 };
const pickup = { latitude: 23.1352, longitude: -82.3596 };
const dropoff = { latitude: 23.1434, longitude: -82.3808 };

let latest: ReturnType<typeof useETA> | null = null;
function Probe(props: { rideStatus: string }) {
  latest = useETA({ driverLocation: driver, pickupLocation: pickup, dropoffLocation: dropoff, rideStatus: props.rideStatus });
  return null;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  pending.length = 0;
  latest = null;
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
});

async function flush() {
  await act(async () => { await Promise.resolve(); });
}

describe('useETA with a destination change', () => {
  it('a late answer for the pickup does not replace the dropoff ETA', async () => {
    act(() => root.render(React.createElement(Probe, { rideStatus: 'driver_en_route' })));
    expect(pending).toHaveLength(1); // pickup route in flight

    act(() => root.render(React.createElement(Probe, { rideStatus: 'in_progress' })));
    expect(pending).toHaveLength(2); // dropoff route in flight

    pending[1]!.resolve({ duration_s: 1200, distance_m: 4700 });
    await flush();
    pending[0]!.resolve({ duration_s: 60, distance_m: 25 });
    await flush();

    expect(latest?.etaMinutes).toBe(20);
    expect(latest?.distanceRemainingM).toBe(4700);
  });

  it('a late answer for the pickup does not undo "arrived at pickup"', async () => {
    act(() => root.render(React.createElement(Probe, { rideStatus: 'driver_en_route' })));
    act(() => root.render(React.createElement(Probe, { rideStatus: 'arrived_at_pickup' })));
    expect(latest?.etaMinutes).toBe(0);

    pending[0]!.resolve({ duration_s: 300, distance_m: 900 });
    await flush();

    expect(latest?.etaMinutes).toBe(0);
    // Round 2: invalidating the request must not leave the spinner on.
    expect(latest?.isCalculating).toBe(false);
  });

  it.each(['arrived_at_destination', 'completed', 'canceled'])(
    'no request left "calculating" after %s',
    async (status) => {
      act(() => root.render(React.createElement(Probe, { rideStatus: 'in_progress' })));
      expect(latest?.isCalculating).toBe(true);
      act(() => root.render(React.createElement(Probe, { rideStatus: status })));
      pending[0]!.resolve({ duration_s: 300, distance_m: 900 });
      await flush();
      expect(latest?.isCalculating).toBe(false);
    },
  );
});
