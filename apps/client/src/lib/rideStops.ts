/** Ride stops as RouteSummary rows, in order, labeled "Parada 1", "Parada 2"… */
export function stopsForSummary(
  waypoints: ReadonlyArray<{ sort_order: number; address: string | null }>,
  label: (n: number) => string,
): Array<{ address: string; label: string }> {
  return [...waypoints]
    .filter((w) => (w.address ?? '').trim().length > 0)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((w, i) => ({ address: (w.address ?? '').trim(), label: label(i + 1) }));
}
