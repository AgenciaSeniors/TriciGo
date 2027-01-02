import { useEffect, useRef, useMemo, useState } from 'react';
import { LEG_MATCH_M, estimateTripProgress, formatArrivalTime, haversineDistance, projectPointOnPolyline } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';

interface UseTripProgressParams {
  driverLocation: GeoPoint | null;
  /**
   * The route the driver is on: the live route from the driver to the dropoff
   * during the trip, or the planned one when there is none yet.
   */
  routeCoordinates: GeoPoint[] | null;
  /**
   * The stops that route was asked to go through, in visit order. A route
   * that was not asked to visit a stop still pending does not move the bar.
   */
  routeStops?: GeoPoint[] | null;
  /** The planned trip's length in meters. */
  totalDistanceM: number | null;
  /**
   * Minutes to the dropoff from the driver's position, from the same source as
   * the rest of the screen. They already count only what is left.
   */
  etaMinutes: number | null;
  rideStatus: string | null;
  /** The dropoff, to measure what is left when there is no route at all. */
  dropoffLocation?: GeoPoint | null;
  /**
   * The stops the driver has not left yet, in visit order. The guess without
   * a route goes through them.
   */
  pendingStops?: GeoPoint[] | null;
  /** Distance from a current Directions response through the pending stops. */
  routedDistanceRemainingM?: number | null;
}

interface TripProgressResult {
  progressPercent: number;
  distanceRemainingM: number | null;
  /** Distance left in km with one decimal, or null when unknown. */
  distanceRemainingKm: string | null;
  /** Minutes to the dropoff, or null when unknown and once there. */
  etaMinutes: number | null;
  arrivalTime: string | null;
  /**
   * Share of `routeCoordinates` (the line the map draws) already behind the
   * driver, 0 to 1, or null without a line. What the map paints as travelled:
   * the live route starts where the driver was when it was fetched, so the
   * trip's share (`progressPercent`) would paint part of the road ahead.
   */
  routeTravelledFraction: number | null;
  isActive: boolean;
}

const INACTIVE_RESULT: TripProgressResult = {
  progressPercent: 0,
  distanceRemainingM: null,
  distanceRemainingKm: null,
  etaMinutes: null,
  arrivalTime: null,
  routeTravelledFraction: null,
  isActive: false,
};

type ProgressState = {
  progressPercent: number;
  distanceRemainingM: number | null;
  routeTravelledFraction: number | null;
  /** The line that share was measured on. */
  travelledLine: GeoPoint[] | null;
};

const EMPTY_PROGRESS: ProgressState = { progressPercent: 0, distanceRemainingM: null, routeTravelledFraction: null, travelledLine: null };

/** The previous state when nothing changed, so a re-render with equal values does not loop. */
function sameProgress(prev: ProgressState, next: ProgressState): ProgressState {
  return prev.progressPercent === next.progressPercent
    && prev.distanceRemainingM === next.distanceRemainingM
    && prev.routeTravelledFraction === next.routeTravelledFraction
    && prev.travelledLine === next.travelledLine
    ? prev
    : next;
}

/**
 * How far back along the route a position may put the driver and still be GPS
 * noise, which the bar does not follow. Further back, what was wrong is the
 * position before (one fix next to a later part of the route): it is dropped.
 */
const GPS_NOISE_M = 100;

/**
 * The bar's high-water mark. It holds for one trip as the screen knows it (the
 * same planned length and pending stops) and only on the route it was measured
 * on: a new route is measured again, whatever the one before said.
 */
interface BarMark {
  trip: string | null;
  /** The route the mark was measured on; null when it is a guess. */
  route: GeoPoint[] | null;
  percent: number;
  /** Meters that were left when it was measured. */
  leftM: number;
}

const NO_MARK: Readonly<BarMark> = { trip: null, route: null, percent: 0, leftM: 0 };

/**
 * What the driver covered of the trip, as the bar counts it (TG-107). The bar measured what
 * was left against the planned length, so a live route longer than the whole planned trip (a
 * detour, or a road the plan did not take) put it at 0 % until what was left dropped under the
 * plan ("0 %" and "4.7 km restantes" after a kilometre). The trip's length is now, on every
 * measure, the planned length or what was covered plus what is left, whichever is longer.
 *
 * Covered is counted, never deduced, and only on the drawn line: what is left along it, from
 * the driver's projected position, goes down between two measures on the same line with the
 * driver on it, and that drop is added (a rise, the driver going back or a bad fix undone, is
 * taken off; the sum has no floor until it is used, so the two cancel). Mapbox's figures are
 * separate route answers, so they are what is left but never count as covered (cross-review
 * R1-02). A line change only starts a new count. So a driver far off a route (#1390's third
 * review) or a route dropped for another leave nothing behind (first review of this change,
 * P1). While what is left is only a guess on the straight line, the trip is the planned
 * length (cross-review R1-01); the count waits for a route. Reaching a stop keeps the count;
 * another planned length or a stop added starts it again.
 */
interface CoveredCount {
  /** The planned length the count is for; null before the first measure. */
  plannedM: number | null;
  /** The stops still pending when it was last measured, in visit order. */
  stops: GeoPoint[];
  /** The running sum of drops along the line; may go below zero, never used below zero. */
  sumM: number;
  /** The line of the last measure with the driver on it, or null. */
  line: GeoPoint[] | null;
  /** What was left along that line at that measure. */
  lastLeftM: number;
}
const NO_COUNT: Readonly<CoveredCount> = { plannedM: null, stops: [], sumM: 0, line: null, lastLeftM: 0 };

const samePoint = (a: GeoPoint, b: GeoPoint) => a.latitude === b.latitude && a.longitude === b.longitude;

/** Whether `now` is `before` with its first stops reached: the same trip, further on. */
function stopsReached(before: GeoPoint[], now: GeoPoint[]): boolean {
  if (now.length > before.length) return false;
  const reached = before.length - now.length;
  return now.every((p, i) => samePoint(p, before[reached + i]!));
}

function tripKey(totalDistanceM: number | null, pendingStops: GeoPoint[] | null): string {
  const stops = (pendingStops ?? []).map((p) => `${p.latitude},${p.longitude}`).join('|');
  return `${totalDistanceM ?? ''}#${stops}`;
}

/**
 * Trip progress from the driver's position: the share of the trip behind and
 * the distance left, measured on the route ahead of the driver (TG-71). The
 * distance left is what the position says.
 *
 * While the driver follows one route the share does not go back with GPS noise
 * (`GPS_NOISE_M`).
 * That mark does not outlive its route: when another one answers, the share is
 * measured on it from scratch, so on a detour it can go down, as the distance
 * left goes up. Holding it across routes kept any wrong measure for the rest
 * of the trip (#1390 review: a route fetched before a stop was added said 51 %
 * at the pickup; a driver off the old route after a gap does the same). A guess
 * on the straight line, without a route, holds nothing.
 *
 * Only active when rideStatus is 'in_progress' or 'arrived_at_destination'.
 */
export function useTripProgress({
  driverLocation,
  routeCoordinates,
  routeStops = null,
  totalDistanceM,
  etaMinutes,
  rideStatus,
  dropoffLocation = null,
  pendingStops = null,
  routedDistanceRemainingM = null,
}: UseTripProgressParams): TripProgressResult {
  const isActive = rideStatus === 'in_progress' || rideStatus === 'arrived_at_destination';
  const arrived = rideStatus === 'arrived_at_destination';

  // Every position counts: the old 5 s throttle had no trailing call, so the
  // last position of a burst was never measured.
  const positionEstimate = useMemo(
    () => (rideStatus === 'in_progress'
      ? estimateTripProgress({
          driver: driverLocation,
          routeAhead: routeCoordinates,
          routeStops,
          plannedDistanceM: totalDistanceM,
          dropoff: dropoffLocation,
          pendingStops,
        })
      : null),
    [rideStatus, driverLocation, routeCoordinates, routeStops, totalDistanceM, dropoffLocation, pendingStops],
  );
  // Directions already measured the detour. Keep the map's travelled share
  // from the polyline, but do not replace these meters with a direct guess.
  const estimate = useMemo(() => {
    if (rideStatus !== 'in_progress' || routedDistanceRemainingM == null || !Number.isFinite(routedDistanceRemainingM) || routedDistanceRemainingM < 0) return positionEstimate;
    return {
      ...positionEstimate,
      remainingM: routedDistanceRemainingM,
      fraction: totalDistanceM != null && totalDistanceM > 0
        ? Math.min(1, Math.max(0, 1 - routedDistanceRemainingM / totalDistanceM))
        : null,
      measuredOn: 'route' as const,
      routeFraction: positionEstimate?.routeFraction ?? null,
      routeLengthM: positionEstimate?.routeLengthM ?? null,
    };
  }, [positionEstimate, routedDistanceRemainingM, totalDistanceM, rideStatus]);
  const trip = tripKey(totalDistanceM, pendingStops);

  const [progress, setProgress] = useState<ProgressState>(EMPTY_PROGRESS);
  const barRef = useRef<BarMark>({ ...NO_MARK });
  const countRef = useRef<CoveredCount>({ ...NO_COUNT });
  // The map's mark holds for one drawn line: a new line starts from its own start.
  const lineRef = useRef<{ route: GeoPoint[] | null; fraction: number }>({ route: null, fraction: 0 });

  useEffect(() => {
    if (!isActive) {
      barRef.current = { ...NO_MARK };
      countRef.current = { ...NO_COUNT };
      lineRef.current = { route: null, fraction: 0 };
      setProgress((prev) => sameProgress(prev, EMPTY_PROGRESS));
      return;
    }
    if (arrived) {
      barRef.current = { ...NO_MARK };
      setProgress((prev) => sameProgress(prev, {
        progressPercent: 100,
        distanceRemainingM: 0,
        routeTravelledFraction: routeCoordinates ? 1 : null,
        travelledLine: routeCoordinates,
      }));
      return;
    }
    if (!estimate) return;

    const plannedM = totalDistanceM != null && totalDistanceM > 0 ? totalDistanceM : null;
    const stopsNow = pendingStops ?? [];
    const prev = countRef.current;
    const count: CoveredCount = prev.plannedM === plannedM && stopsReached(prev.stops, stopsNow)
      ? { ...prev, stops: stopsNow }
      : { ...NO_COUNT, plannedM, stops: stopsNow };
    // Counted on the line alone (positionEstimate), whatever Mapbox says is left.
    const onLine = positionEstimate != null && positionEstimate.measuredOn === 'route'
      && driverLocation != null && routeCoordinates != null && routeCoordinates.length >= 2
      && haversineDistance(driverLocation, projectPointOnPolyline(driverLocation, routeCoordinates).projectedPoint) <= LEG_MATCH_M;
    if (onLine && routeCoordinates && positionEstimate) {
      if (count.line === routeCoordinates) count.sumM += count.lastLeftM - positionEstimate.remainingM;
      count.line = routeCoordinates;
      count.lastLeftM = positionEstimate.remainingM;
    } else {
      count.line = null;
    }
    countRef.current = count;

    const coveredM = Math.max(0, count.sumM);
    const lengthM = plannedM == null ? null
      : estimate.measuredOn === 'route' ? Math.max(plannedM, coveredM + estimate.remainingM) : plannedM;
    const percent = lengthM != null
      ? Math.min(1, Math.max(0, 1 - estimate.remainingM / lengthM)) * 100
      : estimate.fraction != null ? estimate.fraction * 100 : 0;
    const measuredRoute = estimate.measuredOn === 'route' ? routeCoordinates : null;
    const held = barRef.current;
    const sameRoute = measuredRoute !== null && held.route === measuredRoute && held.trip === trip;
    const backM = estimate.remainingM - held.leftM;
    const bar: BarMark = sameRoute && backM > 0 && backM <= GPS_NOISE_M
      ? held
      : { trip, route: measuredRoute, percent, leftM: estimate.remainingM };
    barRef.current = bar;

    let routeTravelledFraction: number | null = null;
    if (routeCoordinates && estimate.routeFraction != null) {
      const line = lineRef.current;
      const backM = (line.fraction - estimate.routeFraction) * (estimate.routeLengthM ?? 0);
      if (line.route !== routeCoordinates || backM <= 0 || backM > GPS_NOISE_M) {
        line.route = routeCoordinates;
        line.fraction = estimate.routeFraction;
      }
      routeTravelledFraction = Math.round(line.fraction * 1000) / 1000;
    }

    setProgress((prev) => sameProgress(prev, {
      progressPercent: Math.round(bar.percent * 10) / 10,
      distanceRemainingM: estimate.remainingM,
      routeTravelledFraction,
      travelledLine: routeCoordinates,
    }));
  }, [isActive, arrived, estimate, positionEstimate, trip, routeCoordinates, totalDistanceM, driverLocation, pendingStops]);

  return useMemo<TripProgressResult>(() => {
    if (!isActive) return INACTIVE_RESULT;

    // Before the first position, the whole trip is ahead.
    const remainingM = progress.distanceRemainingM ?? (arrived ? 0 : totalDistanceM);

    // The minutes to the dropoff already count from the driver's position, so
    // they are not scaled by the progress (that counted the covered part
    // twice). Once there, there are none: the title says "Llegaste".
    const scaledEta = arrived ? null : etaMinutes;

    return {
      progressPercent: progress.progressPercent,
      distanceRemainingM: remainingM,
      distanceRemainingKm: remainingM != null ? (remainingM / 1000).toFixed(1) : null,
      etaMinutes: scaledEta,
      arrivalTime: scaledEta != null && scaledEta > 0 ? formatArrivalTime(scaledEta) : null,
      // A new line is measured after it is drawn. Until then the share is the one of the line
      // before, and said of this one it hid the way to a stop just added (TG-8).
      routeTravelledFraction: progress.travelledLine === routeCoordinates ? progress.routeTravelledFraction : null,
      isActive: true,
    };
  }, [isActive, arrived, progress, etaMinutes, totalDistanceM, routeCoordinates]);
}
