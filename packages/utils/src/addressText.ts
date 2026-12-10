// ============================================================
// TriciGo — Address text cleaning (TG-105)
//
// Google Places and Mapbox hand back address text built for an international
// reader: a Plus code where the place has no street ("4JG2+X45, La Habana"),
// the house number first ("402 Cuba", which reads as the country), a postal
// code ("La Habana 10100"), the country at the end, and owner-typed text with
// broken punctuation ("Belascoain. 409e/ S.Jose, y, Zanja"). That text reached
// the search list, Recientes, Mis viajes and the driver's offer card. A Plus
// code or a raw coordinate tells the driver nothing about where to go.
//
// These helpers are pure (no network, no React) so the providers, the search
// rows and every place that shows a stored address share the same cleaning.
// One rule depends on who wrote the text: a provider's address field
// (`cleanProviderAddress`) or text the app keeps (`cleanStoredAddress`).
//
// MIRROR: supabase/functions/search-places-google/_shared/address-text.ts
// carries a copy of this file from "One Open Location Code" on (Deno cannot
// import @tricigo/utils).
// A test runs both over the same cases; keep them in sync.
// ============================================================

import { stripAccents } from './fuzzyMatch';
import { CUBAN_PLACE_NAMES, HAVANA_RIDER_NEIGHBOURHOODS } from './cubanPlaceNames';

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

/**
 * Words that already say what kind of street follows. A street name without
 * one gets "Calle" when the house number is moved behind it ("402 Cuba" →
 * "Calle Cuba #402"), so "Cuba" cannot be read as the country.
 */
const STREET_TYPE_WORD = /^(?:calle|avenida|avda\.?|ave\.?|av\.?|calzada|calz\.?|callej[oó]n|cj[oó]n\.?|carr\.?|paseo|carretera|autopista|boulevard|bulevar|blvd\.?|camino|sendero|pasaje|malec[oó]n|l[ií]nea|ampliaci[oó]n|prolongaci[oó]n|v[ií]a|circunvalaci[oó]n|reparto|plaza|parque|km\.?|kil[oó]metro)\b/i;

/**
 * The first segment of a provider address when it starts with a house number,
 * Google's international order: "402 Cuba", "1060 Calle 23". Not a corner
 * ("23 y 12"), not a date-named street ("10 de Octubre", "1ro de Mayo"), not
 * a block ("23 e/ L y M") and not a numbered street written the Cuban way,
 * whose own number comes first. After that one comes its house ("23 No. 1206
 * e/ 12 y 14", "23 #1206", "41 1820 e/ 18 y 20"), its letter ("26 B e/ 23 y
 * 25"), its alias ("80 (K)"), its block or corner in other signs ("86 / 107 y
 * 109", "72 & Av. 41"), its side of the Guantánamo grid ("6 Oeste entre 14 y
 * 15 Norte") or just the word ("1 Avenida"). Turning those around would hide
 * the street. Checked over the 4,913 distinct addresses of 12,000 places.
 */
const NUMBER_FIRST = new RegExp(
  '^(\\d{1,5}[A-Za-z]?)\\s+(?=[A-Za-zÀ-ÿ\\d])(?!'
  + [
    '(?:de|del|y|entre|esq\\.?|esquina)\\b',
    'e\\s?/',
    '(?:no|nro|n[uú]m(?:ero)?|n)[.º°]*\\s*\\d',
    '\\d+[A-Za-z]?(?:\\s|$)',
    '[A-Za-z](?:\\s|$)',
    '(?:norte|sur|este|oeste)(?:\\s|$)',
    '(?:avenida|ave|av|calle)\\.?\\s*(?:-|$)',
  ].join('|')
  + ')(.*[A-Za-zÀ-ÿ].*)$',
  'i',
);

/** A Cuban postal code: five digits ("10100", "10400"). */
const POSTAL_CODE = /^\d{5}$/;

/** How a house number is written before its digits: "No.", "Nº", "Núm.", "#". */
const NUMBER_MARK = /(?:#|\b(?:no|nro|n[uú]m(?:ero)?)[.º°]*|\bn[.º°]+)$/i;

/** Roman numerals typed with a lowercase L ("Carlos lll" for "Carlos III"). */
const LOWERCASE_L_NUMERAL = /^[lI]{2,3}$/;

function collapseSpaces(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function isCountry(segment: string): boolean {
  return stripAccents(segment.toLowerCase()).trim() === 'cuba';
}

function cleanSegmentTokens(segment: string): string {
  const tokens = collapseSpaces(segment).split(' ').filter(Boolean);
  const kept: string[] = [];
  for (const token of tokens) {
    if (isPlusCode(token)) continue;
    if (kept.length > 0 && LOWERCASE_L_NUMERAL.test(token) && token.includes('l')) {
      kept.push('I'.repeat(token.length));
      continue;
    }
    kept.push(token);
  }
  return kept.join(' ');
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
  const key = collapseSpaces(stripAccents((segment ?? '').toLowerCase()));
  if (!key) return false;
  if (PLACE_PREFIX.test(key)) return true;
  if (!placeNames) placeNames = new Set(CUBAN_PLACE_NAMES);
  return placeNames.has(key);
}

/**
 * Whether a segment of an address is the street line: whatever is not a
 * Cuban place ("Calle 100", "San Rafael", "Neptuno y Galiano", "Cuba e/
 * Obrapía y Lamparilla"). The country and postal codes are gone by then.
 */
function looksLikeStreet(segment: string): boolean {
  const s = collapseSpaces(segment);
  return !!s && !isCubanPlaceName(s);
}

/**
 * Whether a segment is unmistakably a street line: not a Cuban place, and with
 * a number, a "#" or a corner or block shape ("Calle O'Reilly #304", "Habana
 * 104", "Cuba e/ Obrapía y Lamparilla"). A bare name ("San Rafael", "San
 * Isidro") is not: it can be the barrio Google writes after the street, or a
 * street, and the text cannot tell.
 */
function isStreetLine(segment: string): boolean {
  const s = collapseSpaces(segment);
  if (!looksLikeStreet(s)) return false;
  return /[\d#]/.test(s) || /\S\s+(?:e\/|entre|y|esq\.?|esquina)\s+\S/i.test(s);
}

/** The street a street line starts with: "Cuba e/ Obrapía y Lamparilla" → "Cuba", "Calle O'Reilly #304" → "Calle O'Reilly". */
function leadingStreet(segment: string): string {
  const head = segment.split(/\s+(?:e\/|entre|y|esq\.?|esquina)\s+|\s*#/i)[0] ?? '';
  return head.replace(/\s+\d+[A-Za-z]?$/, '').trim();
}

/**
 * Whether the five digits after `before` are a house number and not a postal
 * code. Houses in the numbered grids of Marianao, La Lisa or Boyeros have five
 * digits ("Avenida 51 No. 12207"), and that number is the only thing that says
 * which door it is. They are one when what comes before is a street: a street
 * word, a number of its own, or a number mark. After a place ("La Habana
 * 10100") or a bare name they are the postal code.
 */
function isFiveDigitHouseNumber(before: string): boolean {
  const s = collapseSpaces(before);
  if (!s || isCubanPlaceName(s) || isCountry(s)) return false;
  return NUMBER_MARK.test(s) || STREET_TYPE_WORD.test(s) || /\d/.test(s);
}

/**
 * Who wrote an address text, which decides how its leading "N NAME" reads:
 *  - 'provider': a provider's address field (Google's formattedAddress,
 *    Mapbox's full_address). It is an address, so "402 Santa Catalina, San
 *    Rafael" is Google's order: only an unmistakable street line after the
 *    head (`isStreetLine`) makes the head a name.
 *  - 'stored': text the app keeps (recents, saved places, trips). It may be a
 *    label "name, address" ("212 Café, Obispo, La Habana"), so any later
 *    segment that is not a Cuban place makes the head a name.
 */
type AddressSource = 'provider' | 'stored';

/**
 * Whether the leading "402 Cuba" of an address is a house number to move
 * behind its street. It is when no later segment is a street (by the rule of
 * the text's source): "402 Cuba, La Habana", and from a provider "402 Santa
 * Catalina, San Rafael, La Habana". When a later segment is a street, the
 * leading text is a name written in front of the address: "304 O'Reilly,
 * Calle O'Reilly #304" and "5 Esquinas, Habana 104" keep their venue names, and
 * a stored "212 Café, Obispo, La Habana" too. The exception is a label an
 * older app wrote with Google's order in front of the street line of the same
 * street, which lacks the number: "402 Cuba, Cuba e/ Obrapía y Lamparilla".
 */
function isLeadingHouseNumber(segments: ReadonlyArray<string>, street: string, number: string, source: AddressSource): boolean {
  const laterStreets = segments.slice(1).filter(source === 'provider' ? isStreetLine : looksLikeStreet);
  if (laterStreets.length === 0) return true;
  const key = streetKey(street);
  const numberShown = new RegExp(`(?:#\\s*|\\b)${number}\\b`, 'i');
  return laterStreets.some((s) => streetKey(leadingStreet(s)) === key && !numberShown.test(s));
}

function cubanNumberOrder(segments: ReadonlyArray<string>, source: AddressSource): string {
  const segment = segments[0]!;
  const m = segment.match(NUMBER_FIRST);
  if (!m || !m[1] || !m[2]) return segment;
  // Google shortens "Calle" to "C.": "250 C. Jesús María".
  const street = m[2].trim().replace(/^c\.\s+/i, 'Calle ');
  // "23 Vedado" is the street 23 in Vedado.
  if (HAVANA_RIDER_NEIGHBOURHOODS.includes(stripAccents(street.toLowerCase()))) return segment;
  if (!isLeadingHouseNumber(segments, street, m[1], source)) return segment;
  const named = STREET_TYPE_WORD.test(street) ? street : `Calle ${street}`;
  // The number goes behind the street, before its block: "Calle Cuba #402 e/ Obrapía y Lamparilla".
  const block = named.search(/\s+(?:e\/|entre\s)/i);
  return block < 0 ? `${named} #${m[1]}` : `${named.slice(0, block)} #${m[1]}${named.slice(block)}`;
}

function cleanText(raw: string | null | undefined, reorderNumber: AddressSource | null): string {
  if (!raw) return '';
  const text = collapseSpaces(raw);
  if (!text || isCoordinateText(text)) return '';

  let segments = text.split(',').map((s) => cleanSegmentTokens(s));

  // Postal codes: a whole segment, or the last word of a later segment. Five
  // digits after a street are its house number and stay.
  segments = segments.map((s, i, all) => {
    // "4JVC+HR3 La Habana 10100" starts with the town once the code is gone.
    if (i === 0) return isCubanPlaceName(s.replace(/\s+\d{5}$/, '')) ? s.replace(/\s+\d{5}$/, '') : s;
    if (POSTAL_CODE.test(s)) return isFiveDigitHouseNumber(all[i - 1]!) ? s : '';
    const before = s.replace(/\s+\d{5}$/, '');
    return before !== s && isFiveDigitHouseNumber(before) ? s : before;
  });
  segments = segments.filter((s) => s.length > 0);

  // A comma-isolated "y" belongs between its neighbours.
  const joined: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.toLowerCase() === 'y' && joined.length > 0 && i + 1 < segments.length) {
      joined[joined.length - 1] = `${joined[joined.length - 1]} y ${segments[i + 1]}`;
      i++;
      continue;
    }
    joined.push(seg);
  }
  segments = joined;

  // The country closes the line only as a suffix; alone it is not an address.
  while (segments.length > 0 && isCountry(segments[segments.length - 1]!)) segments.pop();
  if (segments.length === 0) return '';

  if (reorderNumber) segments[0] = cubanNumberOrder(segments, reorderNumber);

  return segments
    .map((s) => collapseSpaces(s.replace(/(\S)e\/\s*/g, '$1 e/ ').replace(/\be\/(?=\S)/g, 'e/ ')))
    .filter(Boolean)
    .join(', ');
}

/*
 * Cleaning an address for a Cuban reader (both functions below):
 *
 *  - Plus codes are dropped ("4JG2+X45, La Habana" → "La Habana").
 *  - A raw coordinate pair is not an address: it becomes "".
 *  - The country ("Cuba") and postal codes ("La Habana 10100") are dropped;
 *    a five-digit house number is not one ("Avenida 51 No. 12207" stays).
 *  - A leading house number moves behind its street: "402 Cuba" →
 *    "Calle Cuba #402", unless a later segment shows the head is a name
 *    (see `isLeadingHouseNumber`; which segments count depends on who wrote
 *    the text).
 *  - "lll" after a name is the numeral III ("Carlos lll" → "Carlos III").
 *  - A comma-isolated "y" joins its neighbours, and "409e/" gets its space:
 *    "Belascoain. 409e/ S.Jose, y, Zanja" → "Belascoain. 409 e/ S.Jose y Zanja".
 *
 * Both return "" when nothing usable is left; callers show their own fallback
 * text then, never the raw input.
 */

/**
 * Clean the address field of a provider row (Google's formattedAddress,
 * Mapbox's full_address). The text is an address, so a bare name after the
 * head is the barrio, not a street: "402 Santa Catalina, San Rafael, La
 * Habana, Cuba" → "Calle Santa Catalina #402, San Rafael, La Habana". Only a
 * street line with a number, a "#" or a corner keeps the head as a name.
 */
export function cleanProviderAddress(raw: string | null | undefined): string {
  return cleanText(raw, 'provider');
}

/**
 * Clean an address the app keeps (recents, saved places, trips, predictions).
 * It may be a label "name, address" written by the app, so any later segment
 * that is not a Cuban place keeps the head as a name: "212 Café, Obispo, La
 * Habana" stays, "402 Cuba, La Habana" becomes "Calle Cuba #402, La Habana".
 * Cost: a raw Google text already in history whose barrio is also a street
 * name ("402 Santa Catalina, San Rafael") keeps Google's order.
 */
export function cleanStoredAddress(raw: string | null | undefined): string {
  return cleanText(raw, 'stored');
}

/**
 * Clean a provider's place NAME. Same rules as an address, minus the
 * house-number reorder (a venue called "304 O'Reilly" keeps its name), and a
 * name that is only digits ("9") is not a name: returns "" so the row shows
 * its address instead.
 */
export function cleanPlaceName(raw: string | null | undefined): string {
  const name = cleanText(raw, null);
  if (/^[\d\s#.\-/]+$/.test(name)) return '';
  return name;
}

/**
 * Provider types of a row that IS an address and names no venue: Google's
 * street_address, premise, route, intersection, plus_code and geocode, and
 * Mapbox's address and street features.
 */
const ADDRESS_RESULT_TYPES: ReadonlySet<string> = new Set([
  'street_address', 'premise', 'subpremise', 'route', 'intersection', 'plus_code', 'geocode',
  'address', 'secondary_address', 'street', 'block',
]);

/** Whether `name` is the first segment of `address` ("402 Cuba" of "402 Cuba, La Habana, Cuba"). */
function isHeadOf(name: string | null | undefined, address: string | null | undefined): boolean {
  const n = collapseSpaces(name ?? '').toLowerCase();
  const head = collapseSpaces((address ?? '').split(',')[0] ?? '').toLowerCase();
  return !!n && n === head;
}

/**
 * Clean the NAME of a provider row (Google, Mapbox). A row that is an address
 * (its type says so, or it has no type and its name is just the head of its
 * address) is named by its address, cleaned the Cuban way: Google's "402 Cuba"
 * becomes "Calle Cuba #402", so the old form is never shown nor written in
 * front of the cleaned address when the rider picks it. When the name is the
 * head of the address, it is the head of the CLEANED address, so the two can
 * never disagree ("402 Santa Catalina" of "402 Santa Catalina, San Rafael, La
 * Habana" is "Calle Santa Catalina #402", like the address). A venue keeps its
 * own name, even one that starts with its number ("304 O'Reilly"); it is
 * cleaned with `cleanPlaceName`. A typed venue can also be called by a number
 * alone (the restaurant "1830"): from three digits on, and unless it is the
 * house number of its own address, that is its name. Returns "" when no name
 * is left.
 */
export function cleanResultName(
  rawName: string | null | undefined,
  rawAddress: string | null | undefined,
  type?: string | null,
): string {
  const t = (type ?? '').trim().toLowerCase();
  const isHead = isHeadOf(rawName, rawAddress);
  const isAddress = ADDRESS_RESULT_TYPES.has(t) || (!t && isHead);
  if (!isAddress) {
    const own = cleanPlaceName(rawName);
    const digits = (rawName ?? '').trim();
    if (own || !t || !/^\d{3,5}$/.test(digits)) return own;
    return new RegExp(`\\b${digits}\\b`).test(cleanProviderAddress(rawAddress)) ? '' : digits;
  }
  const onlyNumber = /^[\d\s#.\-/]+$/;
  const name = cleanProviderAddress(rawName);
  // "4JG2+X45 La Habana" names a point in La Habana, not La Habana.
  if (!name || onlyNumber.test(name) || addressLostItsStreet(rawName)) return '';
  if (!isHead) return name;
  const head = (cleanProviderAddress(rawAddress).split(',')[0] ?? '').trim();
  return head && !onlyNumber.test(head) ? head : name;
}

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
  if (!raw) return false;
  const text = collapseSpaces(raw);
  if (isCoordinateText(text)) return true;
  const words = text.split(/([\s,]+)/);
  const code = words.findIndex((w) => isPlusCode(w));
  if (code < 0) return false;
  const segments = (part: string[]) => cleanText(`,${part.join('')}`, null).split(',');
  const before = segments(words.slice(0, code));
  const after = segments(words.slice(code + 1));
  const town = (s: string, i: number) => i === after.length - 1 && !isStreetLine(s) && !STREET_TYPE_WORD.test(s.trim());
  return !before.some(looksLikeStreet) && after.every((s, i) => !looksLikeStreet(s) || town(s, i));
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
