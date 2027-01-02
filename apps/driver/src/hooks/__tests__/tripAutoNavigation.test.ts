// @vitest-environment jsdom
// ============================================================
// TriciGo driver — the navigation follows the step of the ride (TG-78)
//
// On 2026-12-06 the pickup navigation kept running through the whole ride: it ends by
// itself only within 20 m of its route's end, and the trip navigation started only when
// nothing was running. The banner read «Inicia el recorrido · 24 m» during the trip and,
// at the destination, rerouted back to the pickup. Now a navigation that does not go
// where the step allows is stopped, and the right one starts.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GeoPoint, TripLeg } from '@tricigo/utils';

// The package barrel loads native storage; the leg helpers are what this hook uses.
vi.mock('@tricigo/utils', async () => {
  const leg = await import('../../../../../packages/utils/src/tripLeg');
  return { ...leg };
});

import { useTripAutoNavigation } from '../useTripAutoNavigation';

const PICKUP: GeoPoint = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF: GeoPoint = { latitude: 23.1386, longitude: -82.3906 };
const STOP: GeoPoint = { latitude: 23.137, longitude: -82.375 };
const DRIVER: GeoPoint = { latitude: 23.1354, longitude: -82.3599 };

interface Props {
  status: string;
  isNavigating: boolean;
  isLoading?: boolean;
  /** The route being loaded; by default none is known. */
  requested?: { destination: GeoPoint; leg: TripLeg | null } | null;
  destination: GeoPoint | null;
  /** The running navigation's leg; by default the one of its point. */
  leg?: TripLeg | null;
  /** The ride's destination; by default DROPOFF. */
  dropoff?: GeoPoint;
  pendingWaypoints?: GeoPoint[];
}

function legOf(p: Props): TripLeg | null {
  if (p.leg !== undefined) return p.leg;
  if (p.destination === PICKUP) return 'pickup';
  if (p.destination === DROPOFF) return 'dropoff';
  return null;
}

const startNavigation = vi.fn();
const stopNavigation = vi.fn();
const updateNavWaypoints = vi.fn();

function Harness(p: Props) {
  useTripAutoNavigation({
    rideId: 'ride-1',
    status: p.status,
    pickupLocation: PICKUP,
    dropoffLocation: p.dropoff ?? DROPOFF,
    pendingWaypoints: p.pendingWaypoints ?? [],
    driverLocation: DRIVER,
    inAppNav: {
      isNavigating: p.isNavigating,
      isLoading: p.isLoading ?? false,
      requested: p.requested ?? null,
      destination: p.destination,
      leg: legOf(p),
      startNavigation,
      updateNavWaypoints,
      stopNavigation,
    },
  });
  return null;
}

let root: Root;

async function render(p: Props) {
  await act(async () => {
    root.render(createElement(Harness, p));
  });
}

beforeEach(() => {
  startNavigation.mockClear();
  stopNavigation.mockClear();
  updateNavWaypoints.mockClear();
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('the navigation follows the step', () => {
  it('starts toward the pickup on accept, as the pickup leg', async () => {
    await render({ status: 'accepted', isNavigating: false, destination: null });
    expect(startNavigation).toHaveBeenCalledWith(PICKUP, [], { leg: 'pickup' });
    expect(stopNavigation).not.toHaveBeenCalled();
  });

  it('keeps the pickup navigation while heading there', async () => {
    await render({ status: 'driver_en_route', isNavigating: true, destination: PICKUP });
    expect(stopNavigation).not.toHaveBeenCalled();
  });

  it('stops the pickup navigation once the trip starts, then starts the trip one', async () => {
    await render({ status: 'accepted', isNavigating: true, destination: PICKUP });
    startNavigation.mockClear();

    await render({ status: 'in_progress', isNavigating: true, destination: PICKUP, pendingWaypoints: [STOP] });
    expect(stopNavigation).toHaveBeenCalledTimes(1);
    // The pickup navigation is not re-threaded through the trip's stops.
    expect(updateNavWaypoints).not.toHaveBeenCalled();
    expect(startNavigation).not.toHaveBeenCalled();

    // The stop lands.
    await render({ status: 'in_progress', isNavigating: false, destination: null, pendingWaypoints: [STOP] });
    expect(startNavigation).toHaveBeenCalledWith(DROPOFF, [STOP], { intro: true, leg: 'dropoff' });
  });

  it('stops the pickup navigation when the arrival at the pickup is marked', async () => {
    await render({ status: 'arrived_at_pickup', isNavigating: true, destination: PICKUP });
    expect(stopNavigation).toHaveBeenCalledTimes(1);
  });

  it('keeps a preview toward the destination the driver started while waiting at the pickup', async () => {
    await render({ status: 'arrived_at_pickup', isNavigating: true, destination: DROPOFF });
    expect(stopNavigation).not.toHaveBeenCalled();
  });

  it('keeps the trip navigation during the trip, re-threaded through new stops', async () => {
    await render({ status: 'in_progress', isNavigating: true, destination: DROPOFF });
    expect(stopNavigation).not.toHaveBeenCalled();
    updateNavWaypoints.mockClear();
    await render({ status: 'in_progress', isNavigating: true, destination: DROPOFF, pendingWaypoints: [STOP] });
    expect(updateNavWaypoints).toHaveBeenCalledWith([STOP]);
    expect(stopNavigation).not.toHaveBeenCalled();
  });

  it('stops guiding at the destination', async () => {
    await render({ status: 'arrived_at_destination', isNavigating: true, destination: DROPOFF });
    expect(stopNavigation).toHaveBeenCalledTimes(1);
  });

  it('stops guiding once the ride is over', async () => {
    await render({ status: 'completed', isNavigating: true, destination: DROPOFF });
    expect(stopNavigation).toHaveBeenCalledTimes(1);
  });

  it('a navigation toward the destination during the pickup leg is stopped', async () => {
    await render({ status: 'driver_en_route', isNavigating: true, destination: DROPOFF });
    expect(stopNavigation).toHaveBeenCalledTimes(1);
  });

  it('does nothing while no navigation runs', async () => {
    await render({ status: 'arrived_at_destination', isNavigating: false, destination: null });
    expect(stopNavigation).not.toHaveBeenCalled();
  });

  it('a round trip (the destination is the pickup): the pickup leg is still stopped when the trip starts', async () => {
    await render({ status: 'driver_en_route', isNavigating: true, destination: PICKUP, leg: 'pickup', dropoff: PICKUP });
    startNavigation.mockClear();

    await render({ status: 'in_progress', isNavigating: true, destination: PICKUP, leg: 'pickup', dropoff: PICKUP });
    expect(stopNavigation).toHaveBeenCalledTimes(1);

    await render({ status: 'in_progress', isNavigating: false, destination: null, dropoff: PICKUP });
    expect(startNavigation).toHaveBeenCalledWith(PICKUP, [], { intro: true, leg: 'dropoff' });
  });
});

describe('a navigation the driver started counts as the automatic one', () => {
  it('a preview toward the destination that runs into the trip: «Salir» does not start another', async () => {
    await render({ status: 'arrived_at_pickup', isNavigating: true, destination: DROPOFF });
    await render({ status: 'in_progress', isNavigating: true, destination: DROPOFF });
    expect(stopNavigation).not.toHaveBeenCalled();
    expect(startNavigation).not.toHaveBeenCalled();

    // The driver taps «Salir», or the preview reaches its end at the destination.
    await render({ status: 'in_progress', isNavigating: false, destination: null });
    expect(startNavigation).not.toHaveBeenCalled();
  });

  it('a navigation toward the pickup already running: stopping it does not start another', async () => {
    await render({ status: 'driver_en_route', isNavigating: true, destination: PICKUP });
    await render({ status: 'driver_en_route', isNavigating: false, destination: null });
    expect(startNavigation).not.toHaveBeenCalled();
  });
});
