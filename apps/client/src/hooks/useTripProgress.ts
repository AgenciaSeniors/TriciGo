import { useEffect, useRef, useMemo, useState } from 'react';
import { projectPointOnPolyline, formatArrivalTime } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';
// projectPointOnPolyline is no longer used here (estimateTripProgress projects);
// the line above stays as it was so the open R9-04 change to these imports merges.
import { estimateTripProgress } from '@tricigo/utils';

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
}

interface TripProgressResult {
  progressPercent: number;
  distanceRemainingM: number | null;
  /** Distance left in km with one decimal, or null when unknown. */
  distanceRemainingKm: string | null;
  /** Minutes to the dropoff, or null when unknown and once there. */
  etaMinutes: number | null;
  arrivalTime: string | null;
  isActive: boolean;
}

const INACTIVE_RESULT: TripProgressResult = {
  progressPercent: 0,
  distanceRemainingM: null,
  distanceRemainingKm: null,
  etaMinutes: null,
  arrivalTime: null,
  isActive: false,
};

type ProgressState = { progressPercent: number; distanceRemainingM: number | null };

/** The previous state when nothing changed, so a re-render with equal values does not loop. */
function sameProgress(prev: ProgressState, progressPercent: number, distanceRemainingM: number | null): ProgressState {
  return prev.progressPercent === progressPercent && prev.distanceRemainingM === distanceRemainingM
    ? prev
    : { progressPercent, distanceRemainingM };
}

/**
 * Trip progress from the driver's position: the share of the trip behind and
 * the distance left, measured on the route ahead of the driver (TG-71). The
 * share never goes back; the distance left is what the position says.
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
        })
      : null),
    [rideStatus, driverLocation, routeCoordinates, totalDistanceM, dropoffLocation],
  );

  const [progress, setProgress] = useState<ProgressState>({
    progressPercent: 0,
    distanceRemainingM: null,
  });
  const maxProgressRef = useRef(0);

  useEffect(() => {
    if (!isActive) {
      maxProgressRef.current = 0;
      setProgress((prev) => sameProgress(prev, 0, null));
      return;
    }
    if (arrived) {
      maxProgressRef.current = 100;
      setProgress((prev) => sameProgress(prev, 100, 0));
      return;
    }
    if (!estimate) return;

    // Monotonic: the bar never goes back, even on a detour.
    const percent = estimate.fraction != null ? estimate.fraction * 100 : 0;
    const clampedPercent = Math.max(percent, maxProgressRef.current);
    maxProgressRef.current = clampedPercent;
    setProgress((prev) => sameProgress(prev, Math.round(clampedPercent * 10) / 10, estimate.remainingM));
  }, [isActive, arrived, estimate]);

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
      isActive: true,
    };
  }, [isActive, arrived, progress, etaMinutes, totalDistanceM]);
}
