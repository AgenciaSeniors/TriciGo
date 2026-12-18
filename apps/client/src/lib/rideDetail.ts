// The trail line lives in @tricigo/utils (the web draws it too, TG-18).
export { buildRideDetailRoute, isDrawablePoint, TRAIL_ENDPOINT_RADIUS_M } from '@tricigo/utils';
export type { DetailPoint } from '@tricigo/utils';

interface RideDurationFields {
  status: string;
  estimated_duration_s?: number | null;
  actual_duration_s?: number | null;
}

/**
 * How long the ride took, in seconds, and whether that is the real time.
 *
 * A completed ride shows how long it really lasted (TG-82: "Tiempo estimado 32 min" on a 15-minute
 * ride). That is actual_duration_s, which the server measures since 00744: from the pickup to the
 * arrival at the destination, on the server's clock. It is the only source: the web, the panel and
 * the receipts read the same column. When the server could not know it (null), and for a ride that
 * is not completed, the screen shows the estimate, labeled as an estimate.
 */
export function rideDetailDuration(ride: RideDurationFields): { seconds: number; actual: boolean } | null {
  if (ride.status === 'completed' && typeof ride.actual_duration_s === 'number' && ride.actual_duration_s > 0) {
    return { seconds: ride.actual_duration_s, actual: true };
  }
  if (typeof ride.estimated_duration_s === 'number' && ride.estimated_duration_s > 0) {
    return { seconds: ride.estimated_duration_s, actual: false };
  }
  return null;
}

/** Whole minutes for the detail, never 0 for a ride that took some seconds. */
export function durationMinutes(seconds: number): number {
  return Math.max(1, Math.round(seconds / 60));
}
