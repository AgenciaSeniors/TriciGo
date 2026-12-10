// ============================================================
// TriciGo — The address of a place the rider picked (TG-105)
//
// A search row has a name and an address, and the rider picks what they read.
// Seconds later the street line of its point arrives ("Obispo e/ Cuba y San
// Ignacio"). It only ADDS to what was picked: every word of the name and of the
// address stays, in its place. It used to replace them, and each rule about
// which part to save lost another one: the house number, the venue's name, or
// both (cross-review rounds 4 to 6).
// ============================================================

import { CUBA_PROVINCES } from './cuba-geo';
import { isCoordinateText, isNearText, isSameText } from './addressText';
import { isCubanPlaceName } from './addressPlaces';
import { parseCornerQuery, parseCubanAddress, type StreetLine } from './geo';

/** A picked row: the venue's name, when it has one, and its address. */
export interface PickedPlace {
  address: string;
  displayName?: string | null;
}

const isProvince = (place: string) => CUBA_PROVINCES.some((p) => isSameText(p.label, place));
const segmentsOf = (address: string) => address.split(',').map((s) => s.trim()).filter(Boolean);

/** Whether some part of an address already says a corner or a block. "San Juan y Martínez" is a municipality. */
function saysCorner(address: string): boolean {
  return segmentsOf(address)
    .filter((s) => !isCubanPlaceName(s))
    .map((s) => s.replace(/\s*\([^)]*\)/g, ''))
    .some((s) => !!parseCubanAddress(s) || !!parseCornerQuery(s));
}

/**
 * `address` with what the street line of its point adds:
 *  - the corner or the block, when the address says none, as one more part
 *    before the town: "Calle Obispo #55, Obispo e/ Cuba y San Ignacio". It does
 *    not ask whether the two name the same street, so it can be wrong about
 *    neither. A part that is, letter by letter, the start of the line is not
 *    written twice: "Calle 23" gives "Calle 23 e/ Calle L y Calle M";
 *  - the municipality, when the address names no place or only the province.
 *
 * The one text it replaces is the stand-in for a point without a street
 * ("Cerca de Baracoa", a raw coordinate), because there the whole address is
 * what is missing. Without a street line it returns `address` as it is.
 */
export function completeAddress(address: string, line: StreetLine | null | undefined): string {
  const street = line?.street.trim();
  if (!line || !street) return address;
  const towns = [line.municipality, line.province]
    .filter((t, i, all): t is string => !!t && (i === 0 || !all[0] || !isSameText(t, all[0])));
  if (!address.trim() || isNearText(address) || isCoordinateText(address)) return [street, ...towns].join(', ');
  if (!/\s(?:e\/|y)\s/.test(street) || saysCorner(address)) return address;

  const startsLine = (s: string) => street.startsWith(`${s} `);
  const segments = segmentsOf(address);
  let end = segments.length;
  while (end > 0 && isCubanPlaceName(segments[end - 1]) && !startsLine(segments[end - 1]!)) end--;
  const own = segments.slice(0, end);
  const places = segments.slice(end);
  if (own.length > 0 && startsLine(own[own.length - 1]!)) own.pop();

  const missing = places.length === 0
    ? towns
    : towns.slice(0, 1).filter((t) => places.every((x) => isProvince(x) && !isSameText(x, t)));
  return [...own, street, ...missing, ...places].join(', ');
}

/**
 * The name of a row when it is more than the start of its address: not the
 * "Vedado" of "Vedado, La Habana" nor the "Calle 23" of "Calle 23 e/ L y M".
 */
export function ownName({ displayName, address }: PickedPlace): string {
  const name = displayName?.trim() ?? '';
  const first = (address ?? '').split(',')[0] ?? '';
  const street = first.split(/\s+(?=(?:e\/|entre|y|esq\.?|esquina)\s|#)/i)[0] ?? '';
  const startsWithIt = [address ?? '', first, street].some((x) => isSameText(x, name));
  return name && !startsWithIt ? name : '';
}

/**
 * The label of a picked row, "name, address" or the address alone, with what
 * `line` adds to the address (`completeAddress`) when it is given. The name is
 * never read nor changed.
 */
export function pickedLabel(place: PickedPlace, line?: StreetLine | null): string {
  const name = ownName(place);
  const address = completeAddress(place.address, line);
  return name ? [name, address.replace(/^Cerca de /, 'cerca de ')].filter(Boolean).join(', ') : address;
}
