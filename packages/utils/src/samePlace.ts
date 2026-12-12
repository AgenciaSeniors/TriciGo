// ============================================================
// TG-105 (part 2): when two rows of a list are the same place.
//
// The rider's search sheet listed "23 y 12, 4JG2+X45, La Habana" under
// Recientes and "23 y 12, La Habana" under Sugeridos: one place, kept twice
// with two texts. Since part 1 both read "23 y 12, La Habana", so the second
// row only repeats the first.
//
// Two rows are the same place when they read the same once cleaned AND their
// points are a few metres apart. Never the distance alone: part 1 merged rows
// by distance and dropped "Calle 23 #110" for being 11 m from "Calle 23 #100".
// Never the text alone either: "Calle 23 #100, Cienfuegos" can be written the
// same in two towns.
// ============================================================

import { cleanAddress } from './addressPlaces';
import { stripAccents } from './fuzzyMatch';
import { haversineDistance } from './geo';

/** How far apart two points of the same place can be (the same corner, a re-pin). */
export const SAME_PLACE_MAX_DISTANCE_M = 50;

export interface PlaceLike {
  address: string | null | undefined;
  latitude: number | null | undefined;
  longitude: number | null | undefined;
}

/** The text two addresses are compared by: cleaned, lowercase, without accents and extra spaces. */
function comparableText(address: string | null | undefined): string {
  return stripAccents(cleanAddress(address).toLowerCase())
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasPoint(p: PlaceLike): p is PlaceLike & { latitude: number; longitude: number } {
  return typeof p.latitude === 'number' && typeof p.longitude === 'number'
    && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
    && !(p.latitude === 0 && p.longitude === 0);
}

/** Whether two rows are the same place: the same clean text and points at most 50 m apart. */
export function isSamePlace(a: PlaceLike, b: PlaceLike): boolean {
  if (!hasPoint(a) || !hasPoint(b)) return false;
  const text = comparableText(a.address);
  if (!text || text !== comparableText(b.address)) return false;
  return haversineDistance(
    { latitude: a.latitude, longitude: a.longitude },
    { latitude: b.latitude, longitude: b.longitude },
  ) <= SAME_PLACE_MAX_DISTANCE_M;
}

/** The rows of `rows` that are not the same place as any of `shown`, in their order. */
export function withoutPlacesShown<T extends PlaceLike>(rows: readonly T[], shown: readonly PlaceLike[]): T[] {
  return rows.filter((r) => !shown.some((s) => isSamePlace(r, s)));
}
