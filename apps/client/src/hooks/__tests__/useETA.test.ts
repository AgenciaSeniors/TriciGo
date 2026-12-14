// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Cross-review R1-01 (round 6): when the destination changes, a late answer for
// the old destination must not overwrite the new ETA.

type Pending = { resolve: (v: { duration_s: number; distance_m: number } | null) => void };
const pending: Pending[] = [];
/** The points each request asked for, in order. */
const asked = vi.hoisted(() => [] as Array<Array<{ lat: number; lng: number }>>);

vi.mock('@tricigo/utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...real,
    fetchRoute: vi.fn((from: { lat: number; lng: number }, to: { lat: number; lng: number }) => {
      asked.push([from, to]);
      return new Promise((resolve) => pending.push({ resolve }));
    }),
    fetchMultiStopRoute: vi.fn((points: Array<{ lat: number; lng: number }>) => {
      asked.push(points);
      return new Promise((resolve) => pending.push({ resolve }));
    }),
  };
});

import { polylineLengthM, tripLeftGuessM, vehicleTripMinutes } from '@tricigo/utils';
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
  asked.length = 0;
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

// TG-71: the hook says which leg its minutes measure, and never passes the
// trip's own duration off as the wait for the driver.
function ProbeWithEstimate(props: { rideStatus: string; withDriver: boolean }) {
  latest = useETA({
    driverLocation: props.withDriver ? driver : null,
    pickupLocation: pickup,
    dropoffLocation: dropoff,
    rideStatus: props.rideStatus,
    estimatedDurationS: 720,
  });
  return null;
}

describe('useETA tags its minutes with the leg', () => {
  it('does not seed the wait for the driver with the trip duration', () => {
    act(() => root.render(React.createElement(ProbeWithEstimate, { rideStatus: 'accepted', withDriver: false })));
    expect(latest?.etaMinutes).toBeNull();
    expect(latest?.etaPhase).toBeNull();
  });

  it('seeds the trip leg with the estimated duration', () => {
    act(() => root.render(React.createElement(ProbeWithEstimate, { rideStatus: 'in_progress', withDriver: false })));
    expect(latest?.etaMinutes).toBe(12);
    expect(latest?.etaPhase).toBe('dropoff');
  });

  it('tags each answer with the leg it measured, and none once arrived', async () => {
    act(() => root.render(React.createElement(ProbeWithEstimate, { rideStatus: 'driver_en_route', withDriver: true })));
    pending[0]!.resolve({ duration_s: 120, distance_m: 400 });
    await flush();
    expect(latest?.etaMinutes).toBe(2);
    expect(latest?.etaPhase).toBe('pickup');

    act(() => root.render(React.createElement(ProbeWithEstimate, { rideStatus: 'arrived_at_pickup', withDriver: true })));
    expect(latest?.etaPhase).toBeNull();

    act(() => root.render(React.createElement(ProbeWithEstimate, { rideStatus: 'in_progress', withDriver: true })));
    pending[pending.length - 1]!.resolve({ duration_s: 540, distance_m: 4600 });
    await flush();
    expect(latest?.etaMinutes).toBe(9);
    expect(latest?.etaPhase).toBe('dropoff');
  });
});

// TG-71, seen on 10-12 on the simulator: the rider added a stop, the bar and the
// distance left went through it, and the minutes went on straight to the dropoff.
const stop = { latitude: 23.1267, longitude: -82.3497 };
const latLng = (p: { latitude: number; longitude: number }) => ({ lat: p.latitude, lng: p.longitude });
type StopProps = {
  stops?: Array<typeof stop>;
  rideStatus?: string;
  withDriver?: boolean;
  estimatedDurationS?: number;
};
function ProbeWithStops({ stops, rideStatus = 'in_progress', withDriver = true, estimatedDurationS }: StopProps) {
  latest = useETA({
    driverLocation: withDriver ? driver : null,
    pickupLocation: pickup,
    dropoffLocation: dropoff,
    rideStatus,
    estimatedDurationS,
    pendingStops: stops,
  });
  return null;
}
const show = (props: StopProps) => act(() => root.render(React.createElement(ProbeWithStops, props)));
const throughStop = [latLng(driver), latLng(stop), latLng(dropoff)];

describe('useETA counts the stops still pending', () => {
  it('a stop added mid-trip is asked for at once, without moving, and tagged', async () => {
    show({ stops: [] });
    pending[0]!.resolve({ duration_s: 600, distance_m: 2700 });
    await flush();
    expect(latest?.etaMinutes).toBe(10);
    expect(latest?.etaStops).toEqual([]);

    show({ stops: [stop] });
    expect(asked[1]).toEqual(throughStop);
    pending[1]!.resolve({ duration_s: 1500, distance_m: 4900 });
    await flush();
    expect(latest?.etaMinutes).toBe(25);
    expect(latest?.etaStops).toEqual([stop]);
    expect(latest?.distanceRemainingM).toBe(4900);
  });

  it('a late answer without the stop does not replace it', async () => {
    show({ stops: [] });
    show({ stops: [stop] });
    pending[1]!.resolve({ duration_s: 1500, distance_m: 4900 });
    await flush();
    pending[0]!.resolve({ duration_s: 600, distance_m: 2700 });
    await flush();
    expect(latest?.etaMinutes).toBe(25);
    expect(latest?.etaStops).toEqual([stop]);
  });

  it('with no route, the guess goes through the stop', async () => {
    show({ stops: [] });
    pending[0]!.resolve(null);
    await flush();
    const direct = latest!.etaMinutes!;

    show({ stops: [stop] });
    pending[1]!.resolve(null);
    await flush();
    const km = (polylineLengthM([driver, stop, dropoff]) * 1.3) / 1000;
    expect(latest?.etaMinutes).toBe(Math.round((km / 20) * 60));
    expect(latest!.etaMinutes!).toBeGreaterThan(direct);
    expect(latest?.etaStops).toEqual([stop]);
  });

  it('the way to the pickup goes through none', async () => {
    show({ stops: [stop], rideStatus: 'driver_en_route' });
    expect(asked).toEqual([[latLng(driver), latLng(pickup)]]);
  });

  it('without a driver position, the minutes are the ride\'s own, which the server counts with its stops', () => {
    show({ stops: [], withDriver: false, estimatedDurationS: 600 });
    expect(latest?.etaMinutes).toBe(10);
    show({ stops: [stop], withDriver: false, estimatedDurationS: 1500 });
    expect(latest?.etaMinutes).toBe(25);
    expect(latest?.etaStops).toEqual([stop]);
  });
});

// TG-107: the minutes come from the vehicle's speed over the distance, the same model the
// booking card used, never from the router's own driving time, which is a car's.
describe('useETA uses the vehicle speed model', () => {
  let shown: ReturnType<typeof useETA> | null = null;
  function VehicleProbe(props: { serviceType: 'triciclo_basico' | 'moto_standard' }) {
    shown = useETA({
      driverLocation: driver, pickupLocation: pickup, dropoffLocation: dropoff,
      rideStatus: 'in_progress', serviceType: props.serviceType,
    });
    return null;
  }

  it('turns the route distance into the vehicle minutes', async () => {
    act(() => root.render(React.createElement(VehicleProbe, { serviceType: 'triciclo_basico' })));
    pending[0]!.resolve({ duration_s: 600, distance_m: 4400 }); // a car: 10 min
    await flush();
    expect(shown?.etaMinutes).toBe(vehicleTripMinutes(4400, 'triciclo_basico'));
    expect(shown?.etaMinutes).not.toBe(10);
  });

  it('gives a moto its own minutes for the same route', async () => {
    act(() => root.render(React.createElement(VehicleProbe, { serviceType: 'moto_standard' })));
    pending[0]!.resolve({ duration_s: 600, distance_m: 4400 });
    await flush();
    expect(shown?.etaMinutes).toBe(vehicleTripMinutes(4400, 'moto_standard'));
  });

  it('without a route, the guess goes at the vehicle speed too', async () => {
    act(() => root.render(React.createElement(VehicleProbe, { serviceType: 'triciclo_basico' })));
    pending[0]!.resolve(null);
    await flush();
    const guessM = tripLeftGuessM(driver, [], dropoff);
    expect(shown?.etaMinutes).toBe(vehicleTripMinutes(guessM, 'triciclo_basico'));
  });
});

// Dispatch review of the speed change (P3): a new vehicle alone asks again, without waiting
// for the 30 s throttle or a 50 m move.
describe('useETA asks again when only the vehicle changes', () => {
  function VehicleProbe(props: { serviceType: 'triciclo_basico' | 'auto_standard' }) {
    latest = useETA({
      driverLocation: driver, pickupLocation: pickup, dropoffLocation: dropoff,
      rideStatus: 'in_progress', serviceType: props.serviceType,
    });
    return null;
  }

  it('measures again for the new vehicle', async () => {
    act(() => root.render(React.createElement(VehicleProbe, { serviceType: 'triciclo_basico' })));
    pending[0]!.resolve({ duration_s: 600, distance_m: 4400 });
    await flush();
    expect(latest?.etaMinutes).toBe(vehicleTripMinutes(4400, 'triciclo_basico'));

    act(() => root.render(React.createElement(VehicleProbe, { serviceType: 'auto_standard' })));
    expect(pending).toHaveLength(2);
    pending[1]!.resolve({ duration_s: 600, distance_m: 4400 });
    await flush();
    expect(latest?.etaMinutes).toBe(vehicleTripMinutes(4400, 'auto_standard'));
  });
});
