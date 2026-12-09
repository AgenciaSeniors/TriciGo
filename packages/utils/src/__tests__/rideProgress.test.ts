import { describe, expect, it } from 'vitest';
import { projectPointOnPolyline, type GeoPoint } from '../geo';
import {
  estimateTripProgress,
  pickRideEtaMinutes,
  polylineLengthM,
  rideEtaPhase,
} from '../rideProgress';

// A straight trip due east along one latitude in Havana: 11 points, ~460 m
// apart, ~4.6 km in all. Point i is i tenths of the way.
const LAT = 23.1357;
const START_LNG = -82.3597;
const STEP = 0.0045;
const point = (i: number): GeoPoint => ({ latitude: LAT, longitude: START_LNG + STEP * i });
const PLANNED: GeoPoint[] = Array.from({ length: 11 }, (_, i) => point(i));
const PLANNED_M = polylineLengthM(PLANNED);
const DROPOFF = PLANNED[10]!;

describe('rideEtaPhase', () => {
  it('measures to the pickup until the driver arrives, then to the dropoff', () => {
    expect(rideEtaPhase('accepted')).toBe('pickup');
    expect(rideEtaPhase('driver_en_route')).toBe('pickup');
    expect(rideEtaPhase('in_progress')).toBe('dropoff');
  });

  it('has no minutes to show once the driver arrived, or outside a ride', () => {
    expect(rideEtaPhase('arrived_at_pickup')).toBeNull();
    expect(rideEtaPhase('arrived_at_destination')).toBeNull();
    expect(rideEtaPhase('completed')).toBeNull();
    expect(rideEtaPhase('searching')).toBeNull();
    expect(rideEtaPhase(null)).toBeNull();
    expect(rideEtaPhase(undefined)).toBeNull();
  });
});

describe('pickRideEtaMinutes', () => {
  it('shows nothing when the driver already arrived, whatever the sources hold', () => {
    // TG-71: "Tu conductor llegó" next to "~12 min", the trip measured to the dropoff.
    const sources = [{ phase: 'dropoff' as const, minutes: 12 }, { phase: 'pickup' as const, minutes: 0 }];
    expect(pickRideEtaMinutes('arrived_at_pickup', sources)).toBeNull();
    expect(pickRideEtaMinutes('arrived_at_destination', sources)).toBeNull();
  });

  it('skips a source measured for the other leg', () => {
    expect(pickRideEtaMinutes('driver_en_route', [{ phase: 'dropoff', minutes: 12 }, { phase: 'pickup', minutes: 4 }])).toBe(4);
    expect(pickRideEtaMinutes('in_progress', [{ phase: 'pickup', minutes: 2 }, { phase: 'dropoff', minutes: 9 }])).toBe(9);
    expect(pickRideEtaMinutes('accepted', [{ phase: 'dropoff', minutes: 12 }])).toBeNull();
  });

  it('takes the first usable source in the order given', () => {
    expect(pickRideEtaMinutes('accepted', [{ phase: 'pickup', minutes: 7 }, { phase: 'pickup', minutes: 9 }])).toBe(7);
    expect(pickRideEtaMinutes('accepted', [null, undefined, { phase: 'pickup', minutes: 9 }])).toBe(9);
  });

  it('skips minutes that are missing or not a time', () => {
    const bad = [
      { phase: 'pickup' as const, minutes: null },
      { phase: 'pickup' as const, minutes: Number.NaN },
      { phase: 'pickup' as const, minutes: -1 },
      { phase: 'pickup' as const, minutes: Number.POSITIVE_INFINITY },
    ];
    expect(pickRideEtaMinutes('accepted', bad)).toBeNull();
    expect(pickRideEtaMinutes('accepted', [...bad, { phase: 'pickup', minutes: 0 }])).toBe(0);
  });
});

describe('polylineLengthM', () => {
  it('adds up the segments, and is 0 for fewer than two points', () => {
    expect(PLANNED_M).toBeGreaterThan(4_550);
    expect(PLANNED_M).toBeLessThan(4_650);
    expect(polylineLengthM([point(0)])).toBe(0);
    expect(polylineLengthM(null)).toBe(0);
  });
});

describe('estimateTripProgress', () => {
  it('measures what is left on the route ahead of the driver, which starts at the driver', () => {
    // The driver covered 3 of the 10 tenths; the live route was fetched from there.
    const driver = point(3);
    const routeAhead = PLANNED.slice(3);
    const estimate = estimateTripProgress({ driver, routeAhead, plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!;
    expect(estimate.remainingM).toBeCloseTo(PLANNED_M * 0.7, -1);
    expect(estimate.fraction).toBeCloseTo(0.3, 2);

    // What the screen did before: the driver projected onto that same route,
    // divided by the trip, is always about 0 (TG-71: "0 %" after a kilometer).
    const before = projectPointOnPolyline(driver, routeAhead).distanceAlongRouteM / PLANNED_M;
    expect(before).toBeLessThan(0.01);
  });

  it('keeps counting down while the driver drives along a route fetched earlier', () => {
    const routeAhead = PLANNED.slice(3);
    const later = estimateTripProgress({ driver: point(6), routeAhead, plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!;
    expect(later.remainingM).toBeCloseTo(PLANNED_M * 0.4, -1);
    expect(later.fraction).toBeCloseTo(0.6, 2);
  });

  it('falls back to the planned route, then to the road distance to the dropoff', () => {
    const onPlanned = estimateTripProgress({ driver: point(5), routeAhead: null, plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!;
    expect(onPlanned.fraction).toBeCloseTo(0.5, 2);

    const noRoutes = estimateTripProgress({ driver: point(5), dropoff: DROPOFF, plannedDistanceM: PLANNED_M * 1.3 })!;
    // Half the straight line, times the 1.3 road factor, over the same factor of the total.
    expect(noRoutes.fraction).toBeCloseTo(0.5, 2);
    expect(noRoutes.remainingM).toBeCloseTo(PLANNED_M * 0.5 * 1.3, -1);
  });

  it('uses the planned route length when the trip length is unknown', () => {
    const estimate = estimateTripProgress({ driver: point(8), routeAhead: PLANNED.slice(8), plannedRoute: PLANNED, plannedDistanceM: null })!;
    expect(estimate.fraction).toBeCloseTo(0.8, 2);
  });

  it('stays between 0 and 1: a detour never goes below 0, the dropoff is 1', () => {
    const detour: GeoPoint[] = [{ latitude: LAT + 0.03, longitude: START_LNG }, point(0), ...PLANNED.slice(1)];
    const away = estimateTripProgress({ driver: detour[0]!, routeAhead: detour, plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!;
    expect(away.remainingM).toBeGreaterThan(PLANNED_M);
    expect(away.fraction).toBe(0);

    const there = estimateTripProgress({ driver: DROPOFF, routeAhead: null, plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!;
    expect(there.remainingM).toBeLessThan(1);
    expect(there.fraction).toBe(1);
  });

  it('knows nothing without a driver position, and no share without a trip length', () => {
    expect(estimateTripProgress({ driver: null, plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })).toBeNull();
    expect(estimateTripProgress({ driver: point(2) })).toBeNull();
    const noTotal = estimateTripProgress({ driver: point(2), dropoff: DROPOFF })!;
    expect(noTotal.fraction).toBeNull();
    expect(noTotal.remainingM).toBeGreaterThan(0);
  });
});

// TG-71 review (R1, R2). A trip whose stop is far off the straight line: the
// pickup, a stop ~2 km north-east, and a dropoff only ~320 m east of the
// pickup. Measured on the straight line to the dropoff alone, the driver at
// the pickup looks 90 % done.
const STOP: GeoPoint = { latitude: LAT + 0.0135, longitude: START_LNG + STEP * 3 };
const NEAR_DROPOFF = point(0.7);
const PLANNED_VIA_STOP: GeoPoint[] = [point(0), STOP, NEAR_DROPOFF];
const PLANNED_VIA_STOP_M = polylineLengthM(PLANNED_VIA_STOP);
const midpoint = (a: GeoPoint, b: GeoPoint): GeoPoint => ({
  latitude: (a.latitude + b.latitude) / 2,
  longitude: (a.longitude + b.longitude) / 2,
});

describe('estimateTripProgress with pending stops (TG-71 review R1)', () => {
  it('threads the straight-line guess through the stops still pending', () => {
    // Without the stop, what the guess measured: about 90 % done at the pickup.
    const blind = estimateTripProgress({ driver: point(0), dropoff: NEAR_DROPOFF, plannedDistanceM: PLANNED_VIA_STOP_M })!;
    expect(blind.fraction).toBeGreaterThan(0.85);

    const guess = estimateTripProgress({
      driver: point(0),
      dropoff: NEAR_DROPOFF,
      pendingStops: [STOP],
      plannedDistanceM: PLANNED_VIA_STOP_M,
    })!;
    expect(guess.measuredOn).toBe('straight_line');
    // The road factor makes the guess longer than the trip: nothing done yet.
    expect(guess.fraction).toBe(0);
    expect(guess.remainingM).toBeCloseTo(PLANNED_VIA_STOP_M * 1.3, -1);
  });

  it('does not trust a route that skips a stop still pending', () => {
    // Fetched before the stops loaded: straight from the driver to the dropoff.
    const stale = estimateTripProgress({
      driver: point(0),
      routeAhead: [point(0), NEAR_DROPOFF],
      dropoff: NEAR_DROPOFF,
      pendingStops: [STOP],
      plannedDistanceM: PLANNED_VIA_STOP_M,
    })!;
    expect(stale.measuredOn).toBe('straight_line');
    expect(stale.fraction).toBe(0);

    // The route through the stop is trusted.
    const fresh = estimateTripProgress({
      driver: point(0),
      routeAhead: PLANNED_VIA_STOP,
      dropoff: NEAR_DROPOFF,
      pendingStops: [STOP],
      plannedDistanceM: PLANNED_VIA_STOP_M,
    })!;
    expect(fresh.measuredOn).toBe('route');
    expect(fresh.remainingM).toBeCloseTo(PLANNED_VIA_STOP_M, -1);
    expect(fresh.fraction).toBeCloseTo(0, 2);
  });

  it('trusts a route once the stop is behind (departed) and no longer pending', () => {
    const afterStop = midpoint(STOP, NEAR_DROPOFF);
    const estimate = estimateTripProgress({
      driver: afterStop,
      routeAhead: [afterStop, NEAR_DROPOFF],
      dropoff: NEAR_DROPOFF,
      pendingStops: [],
      plannedDistanceM: PLANNED_VIA_STOP_M,
    })!;
    expect(estimate.measuredOn).toBe('route');
    expect(estimate.fraction).toBeGreaterThan(0.7);
  });

  it('says whether it measured on a route or guessed on the straight line', () => {
    expect(estimateTripProgress({ driver: point(3), routeAhead: PLANNED.slice(3), plannedDistanceM: PLANNED_M })!.measuredOn).toBe('route');
    expect(estimateTripProgress({ driver: point(3), plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!.measuredOn).toBe('route');
    expect(estimateTripProgress({ driver: point(3), dropoff: DROPOFF, plannedDistanceM: PLANNED_M })!.measuredOn).toBe('straight_line');
  });
});

describe('estimateTripProgress: the share of the drawn route behind the driver (TG-71 review R2)', () => {
  it('is 0 on a route fetched at the driver, whatever the share of the trip', () => {
    const estimate = estimateTripProgress({ driver: point(3), routeAhead: PLANNED.slice(3), plannedDistanceM: PLANNED_M })!;
    expect(estimate.fraction).toBeCloseTo(0.3, 2);
    expect(estimate.routeFraction).toBeCloseTo(0, 2);
  });

  it('grows as the driver drives along a route fetched earlier', () => {
    // Fetched at 3 tenths; the driver is at 6: 3 of that route's 7 tenths are behind.
    const estimate = estimateTripProgress({ driver: point(6), routeAhead: PLANNED.slice(3), plannedDistanceM: PLANNED_M })!;
    expect(estimate.fraction).toBeCloseTo(0.6, 2);
    expect(estimate.routeFraction).toBeCloseTo(3 / 7, 2);
  });

  it('follows the planned route when that is the one drawn, and is null without one', () => {
    expect(estimateTripProgress({ driver: point(5), plannedRoute: PLANNED, plannedDistanceM: PLANNED_M })!.routeFraction).toBeCloseTo(0.5, 2);
    expect(estimateTripProgress({ driver: point(5), dropoff: DROPOFF, plannedDistanceM: PLANNED_M })!.routeFraction).toBeNull();
  });
});
