import { describe, expect, it } from 'vitest';
import { haversineDistance, projectPointOnPolyline, type GeoPoint } from '../geo';
import {
  estimateTripProgress,
  followStops,
  NO_STOP_VISITS,
  pickRideEtaMinutes,
  pickTripRoute,
  polylineLengthM,
  rideEtaPhase,
  routeVisitsStops,
  sameStops,
  type TripRoute,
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

  it('skips minutes to the dropoff that do not count a stop still pending', () => {
    // Seen on 10-12: a stop added mid-trip moved the bar, and the minutes stayed at 10.
    const direct = { phase: 'dropoff' as const, minutes: 10, stops: [] };
    const viaStop = { phase: 'dropoff' as const, minutes: 25, stops: [point(4)] };
    expect(pickRideEtaMinutes('in_progress', [direct, viaStop], [point(4)])).toBe(25);
    expect(pickRideEtaMinutes('in_progress', [direct], [point(4)])).toBeNull();
    // A source that does not say which stops it went through counted none.
    expect(pickRideEtaMinutes('in_progress', [{ phase: 'dropoff', minutes: 10 }], [point(4)])).toBeNull();
  });

  it('skips minutes that still count a stop already left (#1435 review R1-03)', () => {
    const viaStop = { phase: 'dropoff' as const, minutes: 25, stops: [point(4)] };
    const direct = { phase: 'dropoff' as const, minutes: 6, stops: [] };
    expect(pickRideEtaMinutes('in_progress', [viaStop, direct], [])).toBe(6);
    expect(pickRideEtaMinutes('in_progress', [viaStop], [])).toBeNull();
    expect(pickRideEtaMinutes('in_progress', [{ ...viaStop, stops: [point(4), point(6)] }], [point(6)])).toBeNull();
  });

  it('the wait for the driver has no stops: the pending ones are after the pickup', () => {
    expect(pickRideEtaMinutes('driver_en_route', [{ phase: 'pickup', minutes: 4 }], [point(4)])).toBe(4);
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

  it('does not measure on a route that was not asked to visit a stop still pending', () => {
    // Fetched before the stops loaded. However long it winds, it is not this
    // trip's route (third review, R1: its length passed for the right one's).
    const winding = [point(0), { latitude: LAT + 0.03, longitude: START_LNG }, NEAR_DROPOFF];
    expect(polylineLengthM(winding)).toBeGreaterThan(PLANNED_VIA_STOP_M);
    const stale = estimateTripProgress({
      driver: point(0),
      routeAhead: winding,
      routeStops: [],
      dropoff: NEAR_DROPOFF,
      pendingStops: [STOP],
      plannedDistanceM: PLANNED_VIA_STOP_M,
    })!;
    expect(stale.measuredOn).toBe('straight_line');
    expect(stale.remainingM).toBeCloseTo(PLANNED_VIA_STOP_M * 1.3, -1);
    expect(stale.fraction).toBe(0);

    // The route asked to go through the stop is measured on.
    const fresh = estimateTripProgress({
      driver: point(0),
      routeAhead: PLANNED_VIA_STOP,
      routeStops: [STOP],
      dropoff: NEAR_DROPOFF,
      pendingStops: [STOP],
      plannedDistanceM: PLANNED_VIA_STOP_M,
    })!;
    expect(fresh.measuredOn).toBe('route');
    expect(fresh.remainingM).toBeCloseTo(PLANNED_VIA_STOP_M, -1);
    expect(fresh.fraction).toBeCloseTo(0, 2);
  });

  it('measures on the right route even when a stop is far from any road', () => {
    // The stop is 600 m off the road the route can reach: the route is shorter
    // than the straight line through the stop, and it is still the right one.
    const offRoad: GeoPoint = { latitude: LAT + 0.0054, longitude: START_LNG + STEP * 2 };
    const estimate = estimateTripProgress({
      driver: point(0),
      routeAhead: PLANNED.slice(0, 5),
      routeStops: [offRoad],
      dropoff: point(4),
      pendingStops: [offRoad],
      plannedDistanceM: polylineLengthM(PLANNED.slice(0, 5)),
    })!;
    expect(estimate.measuredOn).toBe('route');
    expect(estimate.fraction).toBeCloseTo(0, 2);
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

describe('which route a trip is measured on (TG-71, third review R1)', () => {
  const s1 = point(2);
  const s2 = point(4);
  const s3 = point(6);
  const route = (stops: GeoPoint[]): TripRoute => ({ coordinates: [point(0), ...stops, DROPOFF], stops });

  it('a route visits the pending stops when it was asked for them, in order', () => {
    expect(routeVisitsStops([], [])).toBe(true);
    expect(routeVisitsStops([s1, s2], [s1, s2])).toBe(true);
    // s1 was left after the route was fetched.
    expect(routeVisitsStops([s1, s2], [s2])).toBe(true);
    expect(routeVisitsStops([s1, s2], [])).toBe(true);
    // Added later, or in another order.
    expect(routeVisitsStops([], [s1])).toBe(false);
    expect(routeVisitsStops([s1], [s1, s2])).toBe(false);
    expect(routeVisitsStops([s2, s1], [s1, s2])).toBe(false);
    // The same stop from another source, centimeters away.
    expect(routeVisitsStops([{ latitude: s1.latitude + 1e-7, longitude: s1.longitude }], [s1])).toBe(true);
  });

  it('two stop lists are the same only with the same stops in the same order', () => {
    expect(sameStops([], [])).toBe(true);
    expect(sameStops([s1, s2], [s1, s2])).toBe(true);
    expect(sameStops([s1], [s1, s2])).toBe(false);
    expect(sameStops([s2, s1], [s1, s2])).toBe(false);
  });

  it('picks the live route, then the planned one through the trip\'s stops, then what there is', () => {
    const liveOld = route([s1]);
    const liveNew = route([s1, s2]);
    const plannedOld = route([s1]);
    const plannedNew = route([s1, s2]);
    const now = [s1, s2];
    expect(pickTripRoute(liveNew, plannedNew, now, now)).toBe(liveNew);
    // s2 was just added: the planned route through it answered first.
    expect(pickTripRoute(liveOld, plannedNew, now, now)).toBe(plannedNew);
    expect(pickTripRoute(liveOld, plannedOld, now, now)).toBe(liveOld);
    expect(pickTripRoute(null, plannedOld, now, now)).toBe(plannedOld);
    expect(pickTripRoute(null, null, now, now)).toBeNull();
    // s1 was left: the live route through both is still the one being driven.
    expect(pickTripRoute(liveNew, plannedNew, now, [s2])).toBe(liveNew);
    // s3 replaced s2 in the trip: a plan through s2 is another trip's.
    expect(pickTripRoute(null, plannedNew, [s1, s3], [s3])).toBe(plannedNew);
    expect(estimateTripProgress({
      driver: point(0), routeAhead: plannedNew.coordinates, routeStops: plannedNew.stops, pendingStops: [s3], dropoff: DROPOFF, plannedDistanceM: PLANNED_M,
    })!.measuredOn).toBe('straight_line');
  });
});

describe('a trip out to a stop and back along the same street (TG-71, third review R1)', () => {
  // Pickup at 0, the stop at 4, back past the pickup's street to a dropoff at 1.
  // The way back is the other carriageway, 12 m north.
  const north = (i: number): GeoPoint => ({ latitude: LAT + 12 / 111_320, longitude: START_LNG + STEP * i });
  const OUT = [0, 1, 2, 3, 4].map(point);
  const BACK = [4, 3, 2, 1].map(north);
  const TIP = point(4);
  const END = north(1);
  const ROUTE = [...OUT, ...BACK];
  const ROUTE_M = polylineLengthM(ROUTE);
  const legM = haversineDistance(point(0), point(1));
  /** GPS error across the street and along it, in meters. */
  const off = (p: GeoPoint, dNorth: number, dEast: number): GeoPoint => ({
    latitude: p.latitude + dNorth / 111_320,
    longitude: p.longitude + dEast / (111_320 * Math.cos((LAT * Math.PI) / 180)),
  });
  const measure = (driver: GeoPoint, pendingStops: GeoPoint[], routeStops: GeoPoint[] = [TIP]) =>
    estimateTripProgress({ driver, routeAhead: ROUTE, routeStops, pendingStops, dropoff: END, plannedDistanceM: ROUTE_M })!;

  it('the stop still pending keeps the driver on the way out, whatever the GPS error', () => {
    for (let i = 0.1; i < 4; i += 0.3) {
      for (const dNorth of [-15, 0, 6, 12, 20]) {
        const { fraction } = measure(off(point(i), dNorth, 10), [TIP]);
        expect(Math.abs(fraction! - (i * legM) / ROUTE_M), `at ${i}, ${dNorth} m north`).toBeLessThan(0.01);
      }
    }
  });

  it('once the stop is left, the driver is on the way back', () => {
    for (let i = 3.9; i > 1; i -= 0.3) {
      for (const dNorth of [-20, -12, -6, 0, 15]) {
        const { fraction } = measure(off(north(i), dNorth, 10), []);
        expect(Math.abs(fraction! - ((8 - i) * legM) / ROUTE_M), `at ${i}, ${dNorth} m north`).toBeLessThan(0.01);
      }
    }
  });

  it('next to the dropoff on the way out, the trip is not almost done', () => {
    expect(measure(END, [TIP]).fraction).toBeLessThan(0.2);
    expect(measure(END, []).fraction).toBeCloseTo(1, 2);
  });

  it('follows a driver who drove past a stop nobody marked as left', () => {
    // A straight trip: the stop at 4 is still pending and the driver is at 7.
    const estimate = estimateTripProgress({
      driver: point(7), routeAhead: PLANNED, routeStops: [point(4)], pendingStops: [point(4)], dropoff: DROPOFF, plannedDistanceM: PLANNED_M,
    })!;
    expect(estimate.fraction).toBeCloseTo(0.7, 2);
  });

  it('a driver off the whole route is not past a pending stop', () => {
    // 300 m south of the dropoff, nearer to the way back than to the way out.
    const route = [point(0), { latitude: LAT + 0.02, longitude: START_LNG }, point(3), DROPOFF];
    const stop = route[1]!;
    const { fraction } = estimateTripProgress({
      driver: off(point(8), -300, 0), routeAhead: route, routeStops: [stop], pendingStops: [stop], dropoff: DROPOFF, plannedDistanceM: polylineLengthM(route),
    })!;
    expect(fraction).toBeLessThan(polylineLengthM(route.slice(0, 2)) / polylineLengthM(route) + 0.001);
  });

  it('a trip that stops twice at the same place knows which time is pending', () => {
    // Stops at 2 on the way out, at 4, and at 2 again on the way back.
    const twice = [point(2), TIP, point(2)];
    expect(measure(point(3), [point(2)], twice).fraction! * ROUTE_M).toBeCloseTo(5 * legM, -2);
    expect(measure(point(3), [TIP, point(2)], twice).fraction! * ROUTE_M).toBeCloseTo(3 * legM, -2);
  });

  it('places several stops on a street driven twice', () => {
    // Out past 1 (a stop) to 4 (a stop), back past 3 (a stop) to the dropoff.
    const stops = [point(1.5), TIP, north(3)];
    const at = (driver: GeoPoint, pending: GeoPoint[]) => measure(driver, pending, stops).fraction! * ROUTE_M;
    expect(at(off(point(1), 10, 0), stops)).toBeCloseTo(legM, -2);
    expect(at(off(point(2), 10, 0), stops.slice(1))).toBeCloseTo(2 * legM, -2);
    expect(at(off(north(3.5), -10, 0), stops.slice(2))).toBeCloseTo(4.5 * legM, -2);
    expect(at(off(north(2), -10, 0), [])).toBeCloseTo(6 * legM, -2);
  });
});

describe('followStops', () => {
  type Stop = Parameters<typeof followStops>[2][number];
  const stop = (id: string, at: GeoPoint, extra: Partial<Stop> = {}): Stop => ({ id, ...at, arrived_at: null, ...extra });
  const A = stop('a', point(4));
  const B = stop('b', point(6));
  const metersNorth = (p: GeoPoint, m: number): GeoPoint => ({ ...p, latitude: p.latitude + m / 111_195 });
  /** The driver's positions, one after the other, this far apart in time. */
  const driveEvery = (seconds: number, stops: Stop[], ...positions: GeoPoint[]) => {
    const seen = positions.map((p, i) => ({ ...p, at: i * seconds * 1000 }));
    return seen.reduce(
      (visits, at, i) => followStops(visits, at, stops.filter((s) => !visits.left.includes(s.id)), seen[i - 1] ?? null),
      NO_STOP_VISITS,
    );
  };
  const drive = (stops: Stop[], ...positions: GeoPoint[]) => driveEvery(15, stops, ...positions);
  /** A point this many meters east and north of the pickup. */
  const m = (east: number, north = 0): GeoPoint =>
    metersNorth({ latitude: LAT, longitude: START_LNG + east / (111_195 * Math.cos((LAT * Math.PI) / 180)) }, north);

  it('a stop the driver reached and went away from is left, though nobody marked it', () => {
    expect(drive([A, B], point(3), point(4)).left).toEqual([]);
    expect(drive([A, B], point(3), point(4), point(4.2)).left).toEqual([]); // ~90 m: still there
    expect(drive([A, B], point(3), point(4), point(5)).left).toEqual(['a']);
    expect(drive([A, B], point(4), point(5), point(6), point(7)).left).toEqual(['a', 'b']);
  });

  it('stays left when the driver comes near again', () => {
    expect(drive([A], point(4), point(5), point(4)).left).toEqual(['a']);
  });

  it('one the server says was reached is left once the driver is away: the app may open later', () => {
    const reached = { ...A, arrived_at: '2026-12-10T12:00:00Z' };
    expect(drive([reached], point(5)).left).toEqual(['a']);
    expect(drive([reached], metersNorth(point(4), 100)).left).toEqual([]);
  });

  it('going by a later stop on the way to the first one is not a visit', () => {
    // B is next to the way to A: only the next stop can be reached.
    expect(drive([A, B], point(6), point(5.5), point(4.5))).toEqual(NO_STOP_VISITS);
  });

  it('one the driver never got near is still to come', () => {
    expect(drive([A], metersNorth(point(4), 80), metersNorth(point(5), 80)).left).toEqual([]);
  });

  it('further on along the road is not a visit: in doubt, it is still to come (#1435 review R1-01)', () => {
    // First seen past it: the rider may have added it behind the driver.
    expect(drive([A, B], point(5), point(5.5), point(7))).toBe(NO_STOP_VISITS);
    // ~900 m with nothing seen on the way.
    expect(drive([A], point(3), point(5))).toBe(NO_STOP_VISITS);
  });

  describe('a stop gone by between two positions, neither next to it (#1435 review R1-01)', () => {
    const mid = stop('a', m(0));
    const seenAt = (p: GeoPoint, seconds: number, stopIds?: string[]) => ({ ...p, at: seconds * 1000, stopIds });

    it('the straight line between them goes by it', () => {
      expect(drive([mid], m(-100), m(100))).toEqual({ reached: ['a'], left: [] });
      expect(drive([mid], m(-100), m(100), m(250)).left).toEqual(['a']);
      // The pin is at the door, not in the middle of the street.
      expect(drive([stop('a', m(0, 20))], m(-100), m(100), m(250)).left).toEqual(['a']);
    });

    it('not from the next street, 80 m away, however far apart the positions', () => {
      expect(drive([mid], m(-140, 80), m(140, 80), m(400, 80))).toBe(NO_STOP_VISITS);
      expect(drive([mid], m(-300), m(-300, 80), m(-50, 80), m(200, 80))).toBe(NO_STOP_VISITS);
      // Turned into it before the stop: the line between the two cuts the block.
      expect(drive([mid], m(-140), m(140, 80), m(400, 80))).toBe(NO_STOP_VISITS);
    });

    it('not when they are too far or too long apart to tell the street', () => {
      expect(drive([mid], m(-140), m(150)).reached).toEqual(['a']);
      expect(drive([mid], m(-160), m(150))).toBe(NO_STOP_VISITS);
      expect(driveEvery(60, [mid], m(-100), m(100)).reached).toEqual(['a']);
      expect(driveEvery(61, [mid], m(-100), m(100))).toBe(NO_STOP_VISITS);
    });

    it('not on a GPS jump, nor when the clock goes back', () => {
      expect(driveEvery(2, [mid], m(-100), m(100))).toBe(NO_STOP_VISITS);
      expect(followStops(NO_STOP_VISITS, seenAt(m(100), 0), [mid], seenAt(m(-100), 15))).toBe(NO_STOP_VISITS);
    });

    it('not one added after the first of them: the driver may have been past it already', () => {
      expect(followStops(NO_STOP_VISITS, seenAt(m(100), 15), [mid], seenAt(m(-100), 0, []))).toBe(NO_STOP_VISITS);
      expect(followStops(NO_STOP_VISITS, seenAt(m(100), 15), [mid], seenAt(m(-100), 0, ['a'])).reached).toEqual(['a']);
    });

    it('two stops on the line count in the order of the visit', () => {
      const next = stop('b', m(80));
      expect(drive([mid, next], m(-100), m(180)).reached).toEqual(['a', 'b']);
      // The other way: by the second and then the first. The second is still to come.
      expect(drive([mid, next], m(180), m(-100))).toEqual({ reached: ['a'], left: [] });
      // Ends at the first: the second was before it.
      expect(drive([mid, next], m(180), m(10))).toEqual({ reached: ['a'], left: [] });
    });
  });

  describe('two stops close together (#1435 review R1-02)', () => {
    const first = stop('a', m(0));
    const second = stop('b', m(100));

    it('are both left, though the driver was at the second before being away from the first', () => {
      const positions = [-100, 0, 50, 100, 160, 200, 260, 400].map((east) => m(east));
      expect(drive([first, second], ...positions).left).toEqual(['a', 'b']);
    });

    it('at the second one, the first is left and the second is not', () => {
      expect(drive([first, second], m(0), m(100))).toEqual({ reached: ['a', 'b'], left: ['a'] });
    });

    it('the driver is at the nearest: the second one can be a long way by road', () => {
      const across = stop('b', m(0, 45));
      expect(drive([first, across], m(-100), m(0), m(0, 5))).toEqual({ reached: ['a'], left: [] });
      expect(drive([first, across], m(0), m(200)).left).toEqual(['a']);
    });

    it('coming from the second one\'s side, the first still goes first', () => {
      expect(drive([first, second], m(200), m(100), m(60))).toBe(NO_STOP_VISITS);
      expect(drive([first, second], m(200), m(100), m(0), m(100), m(300)).left).toEqual(['a', 'b']);
    });
  });

  it('gives back the same object when nothing changed', () => {
    const visits = drive([A], point(4));
    const seen = { ...point(4), at: 0 };
    expect(followStops(visits, seen, [A], seen)).toBe(visits);
    expect(followStops(NO_STOP_VISITS, { ...point(1), at: 0 }, [A], null)).toBe(NO_STOP_VISITS);
    expect(followStops(NO_STOP_VISITS, { ...point(1), at: 0 }, [], null)).toBe(NO_STOP_VISITS);
  });
});
