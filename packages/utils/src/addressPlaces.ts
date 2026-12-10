// ============================================================
// TriciGo — Address text that needs the list of Cuban places (TG-105)
//
// Telling a town from a street takes the list: "4JG2+X45, Vedado, La Habana"
// names no street, "4JG2+X45, San Rafael, La Habana" does. Used to tidy any
// address the app shows or keeps, and to know that one has no street left.
// ============================================================

import { stripAccents } from './fuzzyMatch';
import { CUBAN_PLACE_NAMES } from './cubanPlaceNames';
import { cleanPlaceName, hasPlusCode, isCoordinateText, isPlusCode, nearText, tidySegments } from './addressText';

/** A name that says it is a place: "Reparto Eléctrico", "Rpto. Kohly", "Barrio Chino", "Municipio Playa". */
const PLACE_PREFIX = /^(?:reparto|rpto\.?|barrio|municipio|provincia|consejo popular)\s/;

let placeNames: Set<string> | null = null;

/**
 * Whether a segment of an address names a Cuban place and not a street: a
 * province, a municipality or a neighbourhood from `CUBAN_PLACE_NAMES`
 * ("La Habana", "10 de Octubre", "Plaza de la Revolución", "Cerro",
 * "Vedado"), compared without accents or case, or a name that says it is one
 * ("Reparto Eléctrico"). That list leaves out every neighbourhood that is also
 * a street name, so "San Rafael" counts as the street.
 */
export function isCubanPlaceName(segment: string | null | undefined): boolean {
  const key = stripAccents((segment ?? '').toLowerCase()).replace(/\s+/g, ' ').trim();
  if (!key) return false;
  if (PLACE_PREFIX.test(key)) return true;
  if (!placeNames) placeNames = new Set(CUBAN_PLACE_NAMES);
  return placeNames.has(key);
}

/** The segments of an address without postal codes: the five digits after a Cuban place ("La Habana 10100"). */
function addressSegments(raw: string | null | undefined): string[] {
  return tidySegments(raw)
    // Anywhere else five digits may be a house: "Avenida 51 No. 12207", "Avenida 51, 12207".
    .filter((s, i, all) => !(/^\d{5}$/.test(s) && i > 0 && isCubanPlaceName(all[i - 1])))
    .map((s) => (/\s\d{5}$/.test(s) && isCubanPlaceName(s.slice(0, -5)) ? s.slice(0, -5).trim() : s));
}

/**
 * An address without what says nothing to a Cuban reader: Plus codes, raw
 * coordinates, postal codes and the country. It works on any text, also on a
 * label "name, address" the app kept, because it never moves, adds or changes
 * a word. Returns "" when nothing usable is left; callers show their own
 * fallback text then, never the raw input.
 */
export function cleanAddress(raw: string | null | undefined): string {
  return addressSegments(raw).join(', ');
}

/** A segment that says by itself that it is a street: a street word, a number, a "#", a corner or a block. */
const SAYS_STREET = /[\d#]|\S\s+(?:e\/|entre|y|esq\.?|esquina)\s+\S|^(?:calle|avenida|avda\.?|ave\.?|av\.?|calzada|calz\.?|callej[oó]n|cj[oó]n\.?|carr\.?|paseo|carretera|autopista|boulevard|bulevar|blvd\.?|camino|sendero|pasaje|malec[oó]n|l[ií]nea|ampliaci[oó]n|prolongaci[oó]n|v[ií]a|circunvalaci[oó]n|km\.?|kil[oó]metro)(?:\s|$)/i;

/**
 * Whether cleaning removed the only street information the text had: it was a
 * coordinate, or it had a Plus code, in any segment, and everything left is a
 * place ("4JG2+X45, Vedado, La Habana", "Vedado, 4JG2+X45, La Habana"). Such a
 * text needs its street line built from its coordinates.
 *
 * The last name after a Plus code is the town it belongs to, also when the
 * list does not know it ("4JG2+X45, El Jamal, Cuba": the list has no hamlets,
 * which is where Plus codes are used), unless it says it is a street ("4JG2+X45
 * Calle 100"). Any other street or name stays: "4JG2+X45, San Rafael, La
 * Habana", "4JG2+X45, Vedado, Calle 100, La Habana" and "Café Fortuna,
 * 4JG2+X45, La Habana" did not lose it.
 */
export function addressLostItsStreet(raw: string | null | undefined): boolean {
  if (isCoordinateText(raw)) return true;
  if (!raw || !hasPlusCode(raw)) return false;
  const words = raw.split(/([\s,]+)/);
  const code = words.findIndex((w) => isPlusCode(w));
  const before = addressSegments(words.slice(0, code).join(''));
  const after = addressSegments(words.slice(code + 1).join(''));
  return before.every((s) => isCubanPlaceName(s))
    && after.every((s, i) => isCubanPlaceName(s) || (i === after.length - 1 && !SAYS_STREET.test(s)));
}

/**
 * The text of an address for a person to read, wherever it comes from: the
 * server, a recent, a saved place, the draft, a past ride. A place without an
 * address is kept and sent as its coordinate, which the server turns into the
 * real corner (00546), and a text from before TG-105 may have a Plus code. The
 * rider reads the clean address, "Cerca de Baracoa" when only the town is left,
 * or `noAddress` ("Punto en el mapa") when nothing is. No address stays "", so
 * the screen's own placeholder shows. Never send the result.
 *
 * Screens use it through `useShownAddress`; shownAddressGuard.test.ts fails on
 * one that does not.
 */
export function shownAddress(text: string | null | undefined, noAddress: string): string {
  const clean = cleanAddress(text);
  // "Cuba" alone is also a street of La Habana Vieja: only a code or a coordinate is no address.
  if (!clean) return isCoordinateText(text) || hasPlusCode(text) ? noAddress : text?.trim() ?? '';
  return addressLostItsStreet(text) ? nearText(clean) : clean;
}

/** The same for the NAME of a place, which keeps every word: "Banco Popular de Ahorro, Cuba". */
export function shownName(name: string | null | undefined, noAddress: string): string {
  return cleanPlaceName(name) || (name?.trim() ? noAddress : '');
}
