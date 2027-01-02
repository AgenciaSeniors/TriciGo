import type { GeoPoint } from '@tricigo/utils';

/** A stop of the ride: its row in RouteSummary, and where the map draws it. */
export interface RideStop {
  address: string;
  label: string;
  location?: GeoPoint;
}

/** Ride stops as RouteSummary rows, in order, labeled "Parada 1", "Parada 2"… */
export function stopsForSummary(
  waypoints: ReadonlyArray<{ sort_order: number; address: string | null; location?: GeoPoint }>,
  label: (n: number) => string,
): RideStop[] {
  return [...waypoints]
    .filter((w) => (w.address ?? '').trim().length > 0)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((w, i) => ({ address: (w.address ?? '').trim(), label: label(i + 1), ...(w.location ? { location: w.location } : null) }));
}
