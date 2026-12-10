// ============================================================
// TriciGo — Address text (TG-105)
//
// Google Places and Mapbox hand back address text built for an international
// reader: a Plus code where the place has no street ("4JG2+X45, La Habana"),
// the house number first ("402 Cuba", which reads as the country), the country
// at the end, and owner-typed text with broken punctuation ("Belascoain. 409e/
// S.Jose, y, Zanja"). That text reached the search list, Recientes, Mis viajes
// and the driver's offer card. A Plus code or a raw coordinate tells the driver
// nothing about where to go.
//
// What these helpers may do to a text:
//  - take out what says nothing: Plus codes, coordinates, the country;
//  - repair signs: "409e/" gets its space, "Carlos lll" its numeral;
//  - move a house number behind its street, only when the geocoder itself says
//    which word is the street (`houseBehindStreet`).
// They never decide from the words alone that "N NAME" is a house: "161
// Neptuno" is one, "212 Cafe" and "18 Plantas" are names, and nothing in the
// text tells them apart.
//
// MIRROR: supabase/functions/search-places-google/_shared/address-text.ts is a
// copy of this file from "One Open Location Code" on (Deno cannot import
// @tricigo/utils). A test compares the two. What needs the list of Cuban
// places is in addressPlaces.ts, which the Edge Function does not have.
// ============================================================

import { stripAccents } from './fuzzyMatch';

/**
 * One Open Location Code ("Plus code") token: an even number of code
 * characters (2-8), a "+", then 2-3 more. Full codes are 8+2 ("87M2MJ4G+X4");
 * the short form Google shows for places without a street keeps 4 ("4JG2+X45").
 * The code alphabet has no vowels and no 0/1, so a street name never matches.
 */
const PLUS_CODE_TOKEN = /^(?:[23456789CFGHJMPQRVWX]{2}){1,4}\+[23456789CFGHJMPQRVWX]{2,3}$/i;

/** Whether `token` is a single Plus code ("4JG2+X45"). */
export function isPlusCode(token: string | null | undefined): boolean {
  return !!token && PLUS_CODE_TOKEN.test(token.trim());
}

/** A bare "lat, lng" pair: "37.42200, -122.08406", "23.1136,-82.3666". */
const COORDINATE_TEXT = /^\s*-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+\s*$/;

/** Whether `text` is nothing but a raw coordinate pair. */
export function isCoordinateText(text: string | null | undefined): boolean {
  return !!text && COORDINATE_TEXT.test(text);
}

/** Whether a text carries a Plus code in any of its words. */
export function hasPlusCode(text: string | null | undefined): boolean {
  return (text ?? '').split(/[\s,]+/).some(isPlusCode);
}

/** Roman numerals typed with lowercase Ls ("Carlos lll"). No word is "ll" or "lll"; "Il" is one ("Kim Il Sung"). */
const LOWERCASE_L_NUMERAL = /^l{2,3}$/;

function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** A text to compare: no accents, case, dots or double spaces. */
function comparable(s: string): string {
  return collapseSpaces(stripAccents(s.toLowerCase()).replace(/\./g, ''));
}

/** Whether two texts are the same words, whatever their accents, case and dots. */
export function isSameText(a: string, b: string): boolean {
  return comparable(a) === comparable(b);
}

/** The words of a text without Plus codes, with the numerals typed as "lll" written as numerals. */
function tidyWords(text: string): string {
  return collapseSpaces(text).split(' ')
    .filter((word) => word && !isPlusCode(word.replace(/,+$/, '')))
    .map((word, i) => (i > 0 && LOWERCASE_L_NUMERAL.test(word) ? 'I'.repeat(word.length) : word))
    .join(' ');
}

/**
 * The segments of an address text, between commas, without what says nothing
 * to a Cuban reader: Plus codes, and the country at the end. A raw coordinate
 * pair has none. Signs are repaired ("Belascoain. 409e/ S.Jose, y, Zanja" →
 * "Belascoain. 409 e/ S.Jose y Zanja"). Every other word stays, in its place.
 */
export function tidySegments(raw: string | null | undefined): string[] {
  const text = collapseSpaces(raw ?? '');
  if (!text || isCoordinateText(text)) return [];
  const segments: string[] = [];
  const parts = text.split(',').map(tidyWords).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    // A comma-isolated "y" belongs between its neighbours.
    if (parts[i]!.toLowerCase() === 'y' && segments.length > 0 && i + 1 < parts.length) {
      segments[segments.length - 1] += ` y ${parts[++i]}`;
    } else {
      segments.push(parts[i]!);
    }
  }
  while (segments.length > 0 && isSameText(segments[segments.length - 1]!, 'cuba')) segments.pop();
  return segments.map((s) => collapseSpaces(s.replace(/(\S)e\/\s*/g, '$1 e/ ').replace(/\be\/(?=\S)/g, 'e/ ')));
}

/** Street names that already say they are a street: they need no "Calle" in front. */
const STREET_TYPE_WORD = /(?:^|\s)(?:calle|avenida|avda\.?|ave\.?|av\.?)(?:\s|$)|^(?:calzada|calz\.?|callej[oó]n|cj[oó]n\.?|carr\.?|paseo|carretera|autopista|boulevard|bulevar|blvd\.?|camino|sendero|pasaje|malec[oó]n|l[ií]nea|ampliaci[oó]n|prolongaci[oó]n|v[ií]a|circunvalaci[oó]n)(?:\s|$)/i;

/**
 * Google's and Mapbox's "402 Cuba" written the Cuban way, "Calle Cuba #402",
 * so that it does not read as the country. `streets` are the names the
 * geocoder itself gives the street of that place, the full one first (Google's
 * `route` component, Mapbox's `street_name`). Only a text that is exactly one
 * of those names ("C. 23", which gets its full name) or a number and one of
 * them changes; "212 Cafe" on Obispo, "18 Plantas" on Avenida XX Aniversario
 * and "10 de Octubre" stay as they are.
 */
export function houseBehindStreet(text: string, streets: ReadonlyArray<string | null | undefined>): string {
  const house = collapseSpaces(text).match(/^(\d{1,5}[A-Za-z]?)\s+(.+)$/);
  const names = streets.map((s) => collapseSpaces(s ?? '')).filter(Boolean);
  if (names.some((name) => isSameText(name, text))) return names[0]!;
  if (!house || !names.some((name) => isSameText(name, house[2]!))) return text;
  const street = names[0]!;
  return `${STREET_TYPE_WORD.test(street) ? street : `Calle ${street}`} #${house[1]}`;
}

/**
 * The NAME of a place, as it came. Only a Plus code is taken out (and "lll"
 * reads as the numeral III). Returns "" when no name is left and the row has
 * to show its address: a coordinate, a Plus code, a Plus code with a piece of
 * the place's own address ("4JG2+X45 La Habana"), and a bare number ("9"). A
 * place can be called by a number (the restaurant "1830"): three digits or
 * more are a name unless they are in its address.
 */
export function cleanPlaceName(raw: string | null | undefined, address?: string | null): string {
  const text = collapseSpaces(raw ?? '');
  if (!text || isCoordinateText(text)) return '';
  const name = hasPlusCode(text) ? tidyWords(text).replace(/^[\s,]+|[\s,]+$/g, '') : tidyWords(text);
  if (hasPlusCode(text) && tidySegments(name).every((s) => tidySegments(address).some((a) => isSameText(a, s)))) return '';
  if (!/^[\d\s#.\-/]+$/.test(name)) return name;
  return /^\d{3,5}$/.test(name) && !(address ?? '').split(/\D+/).includes(name) ? name : '';
}

/**
 * The text the server's ride backstop (00539, 00546) replaces with the real
 * corner or place of the point: `LIKE 'Cerca de %'`. It stands for a point
 * whose address names no street, and it still reads well if nothing is found.
 */
const NEAR_PREFIX = 'Cerca de ';

/** Whether `text` is the "Cerca de …" stand-in for a point without a street. */
export function isNearText(text: string | null | undefined): boolean {
  return !!text && text.trimStart().startsWith(NEAR_PREFIX);
}

/** "Baracoa" → "Cerca de Baracoa". A text that already says it stays as it is. */
export function nearText(place: string): string {
  return isNearText(place) ? place.trim() : `${NEAR_PREFIX}${place.trim()}`;
}

/** "Cerca de Baracoa" → "Baracoa"; any other text stays as it is. */
export function withoutNearText(text: string): string {
  return isNearText(text) ? text.trim().slice(NEAR_PREFIX.length).trim() : text;
}

// ─── Street identity ─────────────────────────────────────────

const LEADING_STREET_TYPE = /^(?:calle|avenida|avda\.?|ave\.?|av\.?|calzada|calz\.?|callej[oó]n|cj[oó]n\.?|carr\.?|paseo|carretera|autopista|boulevard|bulevar|blvd\.?|camino|sendero|pasaje)\s+/i;

function streetKey(name: string): string {
  return collapseSpaces(stripAccents(name.toLowerCase()).replace(LEADING_STREET_TYPE, '').replace(/[.]/g, ''));
}

/**
 * The names a street answers to: its official name and, for OSM's
 * "Official (Alias)" form, the alias. "Avenida de los Presidentes (Calle G)"
 * → ["de los presidentes", "g"], so it is the same street as "Avenida de los
 * Presidentes" and as "Calle G".
 */
export function streetIdentityKeys(name: string | null | undefined): string[] {
  if (!name) return [];
  const m = name.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  const parts = m && m[1] && m[2] ? [m[1], m[2]] : [name];
  return parts.map(streetKey).filter(Boolean);
}

/** Whether two street names refer to the same street (shared official name or alias). */
export function isSameStreetName(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = streetIdentityKeys(a);
  const kb = new Set(streetIdentityKeys(b));
  return ka.some((k) => kb.has(k));
}

/**
 * The Cuban street line for a point: "X e/ Y y Z" on a block, "X y Y" at a
 * corner, "X" alone. Cross streets that are the main street again, or each
 * other under another name, are dropped first: Avenida de los Presidentes has
 * two carriageways, so Línea crosses it twice, and the old line read "Línea e/
 * Avenida de los Presidentes (Calle G) y Avenida de los Presidentes", a block
 * that does not exist, for the corner of Línea and G.
 */
export function cubanStreetLine(main: string, crosses: ReadonlyArray<string>): string {
  const kept: string[] = [];
  for (const cross of crosses) {
    if (!cross || !cross.trim()) continue;
    if (isSameStreetName(cross, main)) continue;
    if (kept.some((k) => isSameStreetName(k, cross))) continue;
    kept.push(cross.trim());
  }
  if (kept.length >= 2) return `${main} e/ ${kept[0]} y ${kept[1]}`;
  if (kept.length === 1) return `${main} y ${kept[0]}`;
  return main;
}

/**
 * Whether a street line is a real Cuban address the rider can be told is
 * exact: a street, a corner of two different streets, or a block between two
 * different streets that are not the street itself. A block with one side
 * ("23 e/ L"), a block whose sides are the same street, a Plus code or a
 * coordinate is not.
 */
export function isValidStreetLine(street: string | null | undefined): boolean {
  if (!street) return false;
  const line = collapseSpaces(street);
  if (!line || isCoordinateText(line)) return false;
  if (line.split(' ').some((t) => isPlusCode(t))) return false;
  const block = line.match(/^(.+?)\s+(?:e\/|entre)\s+(.*)$/i);
  if (block) {
    const main = block[1]!;
    const sides = block[2]!.split(/\s+y\s+/i).map((s) => s.trim()).filter(Boolean);
    if (sides.length !== 2) return false;
    const [a, b] = sides as [string, string];
    if (isSameStreetName(a, b) || isSameStreetName(a, main) || isSameStreetName(b, main)) return false;
    return true;
  }
  const corner = line.split(/\s+y\s+/i);
  if (corner.length === 2) {
    const [a, b] = corner as [string, string];
    if (!a.trim() || !b.trim() || isSameStreetName(a, b)) return false;
  }
  return true;
}
