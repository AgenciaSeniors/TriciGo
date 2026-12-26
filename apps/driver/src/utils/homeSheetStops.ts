/**
 * TG8-C3-05: the driver home sheet's stops under the logo strip's cap. Every stop goes
 * through the cap (in points: gorhom reads a number as a height and a percent string as a
 * share of its container), repeated heights go, and the initial index points at the same
 * resting height in the list that is left. If the cap is below the resting stop, the sheet
 * could not show its content there: the ladder stays master's (the content comes first),
 * the same array: the library works its stops out again for a new one.
 */
export function homeSheetStops(
  ladder: (string | number)[],
  initialIndex: number,
  containerPx: number | null | undefined,
  cap: number | null | undefined,
): { stops: (string | number)[]; initialIndex: number; capped: boolean } {
  const master = { stops: ladder, initialIndex, capped: false };
  if (typeof containerPx !== 'number' || !Number.isFinite(containerPx) || containerPx <= 0) return master;
  if (typeof cap !== 'number' || !Number.isFinite(cap)) return master;
  const px = ladder.map((p) => (typeof p === 'number' ? p : (containerPx * parseFloat(p)) / 100));
  const rest = px[initialIndex];
  if (rest === undefined || !px.every(Number.isFinite) || cap < rest) return master;
  const round = (n: number) => Math.round(n * 100) / 100;
  const stops = Array.from(new Set(px.map((p) => round(Math.min(p, cap))))).sort((a, b) => a - b);
  return { stops, initialIndex: stops.indexOf(round(rest)), capped: true };
}

/**
 * TG8-C4-03: what the home sheet does when its stops change under it. gorhom keeps the
 * index and moves to detents[index]; when that index is gone (the dynamic stop merged
 * into the capped top one) it does not move at all. The library has the stops given
 * here plus, at most, one dynamic stop above them: an index past the given ones goes
 * to the highest stop still there ('top', expand()); any other is still a stop ('keep').
 */
export function sheetIndexAfterStopsChange(index: number | null | undefined, stopsCount: number): 'keep' | 'top' {
  return typeof index === 'number' && index >= stopsCount ? 'top' : 'keep';
}
