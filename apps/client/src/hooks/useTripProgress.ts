import { useEffect, useRef, useMemo, useState } from 'react';
import { estimateTripProgress, formatArrivalTime } from '@tricigo/utils';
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
};

const EMPTY_PROGRESS: ProgressState = { progressPercent: 0, distanceRemainingM: null, routeTravelledFraction: null };

/** The previous state when nothing changed, so a re-render with equal values does not loop. */
function sameProgress(prev: ProgressState, next: ProgressState): ProgressState {
  return prev.progressPercent === next.progressPercent
    && prev.distanceRemainingM === next.distanceRemainingM
    && prev.routeTravelledFraction === next.routeTravelledFraction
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
  // The map's mark holds for one drawn line: a new line starts from its own start.
  const lineRef = useRef<{ route: GeoPoint[] | null; fraction: number }>({ route: null, fraction: 0 });

  useEffect(() => {
    if (!isActive) {
      barRef.current = { ...NO_MARK };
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
      }));
      return;
    }
    if (!estimate) return;

    const percent = estimate.fraction != null ? estimate.fraction * 100 : 0;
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
    }));
  }, [isActive, arrived, estimate, trip, routeCoordinates]);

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
      routeTravelledFraction: progress.routeTravelledFraction,
      isActive: true,
    };
  }, [isActive, arrived, progress, etaMinutes, totalDistanceM]);
}
