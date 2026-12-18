/** The distance in the summary of a finished trip, in km with one decimal. */
export interface CompletedTripDistance {
  km: string;
  /** Nothing was measured: this is the distance the trip was quoted with. */
  estimated: boolean;
}

/** "3.1", or null when there is no distance or it would read "0.0". */
function readableKm(meters: number | null | undefined): string | null {
  if (meters == null || !Number.isFinite(meters)) return null;
  const km = (meters / 1000).toFixed(1);
  return Number(km) > 0 ? km : null;
}

/**
 * The distance measured on the trip; without one (no GPS points reached the server), the
 * estimate, marked as such; without either, null. It never reads "0.0 km" (TG-96).
 */
export function completedTripDistance(
  measuredM: number | null | undefined,
  estimatedM: number | null | undefined,
): CompletedTripDistance | null {
  const measured = readableKm(measuredM);
  if (measured) return { km: measured, estimated: false };
  const estimated = readableKm(estimatedM);
  return estimated ? { km: estimated, estimated: true } : null;
}
