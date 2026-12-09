import { useEffect, useRef, useMemo, useState } from 'react';
import { projectPointOnPolyline, formatArrivalTime } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';
// projectPointOnPolyline is no longer used here (estimateTripProgress projects);
// the line above stays as it was so the open R9-04 change to these imports merges.
import { estimateTripProgress } from '@tricigo/utils';
import type { TripProgressSource } from '@tricigo/utils';

interface UseTripProgressParams {
  driverLocation: GeoPoint | null;
  /**
   * The route the driver is on: the live route from the driver to the dropoff
   * during the trip, or the planned one when there is none yet.
   */
  routeCoordinates: GeoPoint[] | null;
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
   * a route goes through them, and a route that skips one is not trusted.
   */
  pendingStops?: GeoPoint[] | null;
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
 * The bar's high-water mark. It holds for one trip as the screen knows it (the
 * same planned length and pending stops): a new length or a stop added or left
 * is a different trip, measured again.
 */
interface BarMark {
  trip: string | null;
  percent: number;
  /** What the mark was measured on; null before the first measure of this trip. */
  measuredOn: TripProgressSource | null;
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
 * The share never goes back on a route, even on a detour. A guess on the
 * straight line (no route yet) never holds it: the first measure on a route
 * replaces it, and once there is one a guess does not move it (#1390 review:
 * a guess of 90 % at the pickup stayed for the whole trip).
 *
 * Only active when rideStatus is 'in_progress' or 'arrived_at_destination'.
 */
export function useTripProgress({
  driverLocation,
  routeCoordinates,
  totalDistanceM,
  etaMinutes,
  rideStatus,
  dropoffLocation = null,
  pendingStops = null,
}: UseTripProgressParams): TripProgressResult {
  const isActive = rideStatus === 'in_progress' || rideStatus === 'arrived_at_destination';
  const arrived = rideStatus === 'arrived_at_destination';

  // Every position counts: the old 5 s throttle had no trailing call, so the
  // last position of a burst was never measured.
  const estimate = useMemo(
    () => (rideStatus === 'in_progress'
      ? estimateTripProgress({
          driver: driverLocation,
          routeAhead: routeCoordinates,
          plannedDistanceM: totalDistanceM,
          dropoff: dropoffLocation,
          pendingStops,
        })
      : null),
    [rideStatus, driverLocation, routeCoordinates, totalDistanceM, dropoffLocation, pendingStops],
  );
  const trip = tripKey(totalDistanceM, pendingStops);

  const [progress, setProgress] = useState<ProgressState>(EMPTY_PROGRESS);
  const barRef = useRef<BarMark>({ trip: null, percent: 0, measuredOn: null });
  // The map's mark holds for one drawn line: a new line starts from its own start.
  const lineRef = useRef<{ route: GeoPoint[] | null; fraction: number }>({ route: null, fraction: 0 });

  useEffect(() => {
    if (!isActive) {
      barRef.current = { trip: null, percent: 0, measuredOn: null };
      lineRef.current = { route: null, fraction: 0 };
      setProgress((prev) => sameProgress(prev, EMPTY_PROGRESS));
      return;
    }
    if (arrived) {
      barRef.current = { trip, percent: 100, measuredOn: 'route' };
      setProgress((prev) => sameProgress(prev, {
        progressPercent: 100,
        distanceRemainingM: 0,
        routeTravelledFraction: routeCoordinates ? 1 : null,
      }));
      return;
    }
    if (!estimate) return;

    const percent = estimate.fraction != null ? estimate.fraction * 100 : 0;
    const bar = barRef.current;
    if (bar.trip !== trip) {
      // A different trip (first measure, a new length, a stop added or left).
      bar.trip = trip;
      bar.percent = 0;
      bar.measuredOn = null;
    }
    if (estimate.measuredOn === 'route') {
      // On a route the bar never goes back, even on a detour; but a guess it
      // held so far is replaced, whatever it said.
      bar.percent = bar.measuredOn === 'route' ? Math.max(bar.percent, percent) : percent;
      bar.measuredOn = 'route';
    } else if (bar.measuredOn !== 'route') {
      bar.percent = Math.max(bar.percent, percent);
      bar.measuredOn = 'straight_line';
    }
    // else: a guess never moves a bar measured on a route.

    let routeTravelledFraction: number | null = null;
    if (routeCoordinates && estimate.routeFraction != null) {
      const line = lineRef.current;
      if (line.route !== routeCoordinates) {
        line.route = routeCoordinates;
        line.fraction = estimate.routeFraction;
      } else {
        line.fraction = Math.max(line.fraction, estimate.routeFraction);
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
