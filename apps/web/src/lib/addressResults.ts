// ============================================================
// TG-126: the web search box merges its four sources in one pure step.
//
// The component used to dedupe every row within 100 m of another, whatever
// its name, and to pick the survivor by specificity BEFORE ranking: a Plus
// code with a high specificity could erase "Hotel Nacional de Cuba", and a
// cafe could erase the bank next door. This module mirrors the rider app's
// order (AddressSearchInput): category filter per source, eligibility, street
// anchor, venues before streets, shared dedupe, ranking, cap. It reuses the
// shared helpers of @tricigo/utils and does not change their ranking.
//
// Plan review R1 (Codex, tg126-plan): the shared `isSameSearchPlace` takes two
// rows within 100 m sharing 30% of their words for one place. Two houses of
// the same street ("Calle Obispo #55" and "#57") and two businesses on one
// corner ("Cafetería La Esquina" and "Bar La Esquina") are not. Those pairs
// are protected here before the shared dedupe runs.
// ============================================================

import {
  addressLostItsStreet,
  asReceived,
  capSearchResults,
  cleanPlaceName,
  cleanProviderResult,
  computeSpecificity,
  dedupeSearchResults,
  filterCategoryQueryResults,
  filterProviderStreetsByLocalAnchor,
  haversineDistance,
  isCoordinateText,
  isCubanPlaceName,
  isNearText,
  isProviderStreetResult,
  isSameText,
  isZoneLevelResult,
  mapExternalCategoryToTricigo,
  mapOsmCategoryToTricigo,
  proximityBucket,
  rankSearchResults,
  searchOriginInCuba,
  searchResultCap,
  stripAccents,
  usablePosition,
} from '@tricigo/utils';
import type { ReceivedText, SearchBoxResult } from '@tricigo/utils';

/** A row of the web search box. */
export interface AddressResult {
  address: string;
  latitude: number;
  longitude: number;
  place_name: string;
  /** A cross-street completion with no geometry (NaN): selecting it completes the text. */
  needsResolution?: boolean;
  category?: string;
  /** Provider category (Google `types[0]`), or OSM `class` for Nominatim. */
  matchedCategory?: string | null;
  matchReason?: SearchBoxResult['matchReason'];
  tricigoCategory?: string | null;
  source?: 'searchbox' | 'nominatim' | 'supabase' | 'google' | 'mapbox';
  specificity?: number;
  addressNeedsStreet?: boolean;
  /** The provider's text, which rows are compared by. Never shown nor kept. */
  received?: ReceivedText;
  /**
   * Review v2 (B15): the provider's whole place text (Nominatim `display_name`),
   * read only to decide whether a far row is named by the query. The shown
   * address may be shorter. Never shown nor kept.
   */
  localityText?: string;
}

type GeoPoint = { latitude: number; longitude: number };

/** OSM `class` values whose rows are a street, not a venue. */
const OSM_STREET_CLASSES: ReadonlySet<string> = new Set(['highway']);

/** OSM `class` values whose rows are an area, not a place to be driven to. */
const OSM_AREA_CLASSES: ReadonlySet<string> = new Set(['boundary', 'place']);

/** Category given to a corner found by `find_intersection_point`. */
export const CORNER_CATEGORY = 'intersection';

// ─── Source adapters ───

/** Copy the fields the merge needs from a shared provider row. */
export function fromSearchBox(r: SearchBoxResult, source?: AddressResult['source']): AddressResult {
  return {
    address: r.full_address || r.address,
    latitude: r.latitude,
    longitude: r.longitude,
    place_name: r.place_name,
    category: r.category,
    matchedCategory: r.matchedCategory ?? null,
    matchReason: r.matchReason,
    tricigoCategory: r.tricigoCategory ?? null,
    source: source ?? (r.source === 'overpass' ? 'nominatim' : r.source),
    specificity: r.specificity,
    addressNeedsStreet: r.addressNeedsStreet || undefined,
    received: r.received,
  };
}

/** A Nominatim search item (jsonv2 `format=json&addressdetails=1&namedetails=1`). */
export interface NominatimItem {
  lat?: string | number;
  lon?: string | number;
  name?: string;
  display_name?: string;
  class?: string;
  type?: string;
  namedetails?: Record<string, string | undefined>;
}

/**
 * A Nominatim item in the provider shape, cleaned like Google and Mapbox rows
 * (`cleanProviderResult`), with its OSM category. Null when it has no usable
 * point or no text.
 */
export function fromNominatim(item: NominatimItem): AddressResult | null {
  const latitude = typeof item.lat === 'number' ? item.lat : parseFloat(item.lat ?? '');
  const longitude = typeof item.lon === 'number' ? item.lon : parseFloat(item.lon ?? '');
  if (!usablePosition(latitude, longitude)) return null;
  const nameFromDetails = item.namedetails?.name || item.namedetails?.['name:es'] || '';
  const genericName = item.name || item.display_name?.split(',')[0] || '';
  const placeName = nameFromDetails.length > genericName.length ? nameFromDetails : genericName;
  const address = (item.display_name || '').split(', ').slice(0, 3).join(', ');
  const osmClass = item.class ?? '';
  const raw: SearchBoxResult = {
    address,
    full_address: address,
    latitude,
    longitude,
    place_name: placeName,
    category: item.type || osmClass,
    matchedCategory: osmClass || null,
    tricigoCategory: mapOsmCategoryToTricigo(item.class, item.type),
    source: 'nominatim',
    specificity: computeSpecificity(placeName),
  };
  const cleaned = cleanProviderResult(raw);
  if (!cleaned) return null;
  const row = fromSearchBox(cleaned, 'nominatim');
  // B15: the shown address keeps three segments; the decision reads them all.
  return item.display_name ? { ...row, localityText: item.display_name } : row;
}

// ─── Row predicates ───

function hasUsablePoint(r: AddressResult): boolean {
  return !!usablePosition(r.latitude, r.longitude);
}

/** A Nominatim row that is a street (OSM `highway`). */
function isNominatimStreet(r: AddressResult): boolean {
  return r.source === 'nominatim' && OSM_STREET_CLASSES.has(asReceived(r).matchedCategory ?? '');
}

/** A row from `search_streets` (our surveyed corners). */
function isLocalStreet(r: AddressResult): boolean {
  return r.source === 'supabase' && r.category === 'street';
}

/** Any street-shaped row: local, provider or OSM. */
export function isStreetRow(r: AddressResult): boolean {
  return isLocalStreet(r) || isProviderStreetResult(r) || isNominatimStreet(r) || r.category === CORNER_CATEGORY;
}

function isAreaRow(r: AddressResult): boolean {
  if (isZoneLevelResult(r)) return true;
  return r.source === 'nominatim' && OSM_AREA_CLASSES.has(asReceived(r).matchedCategory ?? '');
}

/**
 * The name a row has of its own, from the text the provider sent: never a
 * Plus code, a coordinate, a "Cerca de" stand-in or a town alone.
 */
export function independentName(r: AddressResult): string {
  const raw = asReceived(r);
  const name = cleanPlaceName(raw.place_name, raw.address);
  if (!name || isNearText(name) || isCoordinateText(name)) return '';
  if (name.split(',').every((s) => isCubanPlaceName(s.trim()))) return '';
  return name;
}

/**
 * TG-126 (F28/F63): a fresh row whose address was only a Plus code or a
 * coordinate is offered only when it has a real name of its own. A code alone,
 * or with a town, is not a place the rider can pick.
 */
export function isEligibleFreshRow(r: AddressResult): boolean {
  if (!hasUsablePoint(r)) return false;
  const raw = asReceived(r);
  const lostStreet = !!r.addressNeedsStreet || addressLostItsStreet(raw.address);
  if (!lostStreet) return true;
  return independentName(r) !== '';
}

function normalizeWords(text: string): string {
  return stripAccents(text.toLowerCase()).replace(/[^a-z0-9#]+/g, ' ').trim();
}

/**
 * Whether the query names, as a complete phrase, a Cuban place that the row
 * also names in one of its address segments ("Parque de la Libertad,
 * Matanzas"). That row is intentional even when it is far away.
 */
export function queryNamesRowLocality(query: string, r: AddressResult): boolean {
  const q = ` ${normalizeWords(query)} `;
  const segments = [r.address, asReceived(r).address, r.localityText]
    .flatMap((a) => (a ?? '').split(','))
    .map((s) => s.trim())
    .filter((s) => s && isCubanPlaceName(s));
  return segments.some((s) => {
    const key = normalizeWords(s);
    return key.length > 0 && q.includes(` ${key} `);
  });
}

/**
 * F36: with a search origin in Cuba only nearby rows are suggested (the first
 * proximity bucket, 25 km), unless the query names the row's locality. With no
 * origin the search is national.
 */
export function isNearbyOrNamed(r: AddressResult, origin: GeoPoint | null, query: string): boolean {
  if (!origin) return true;
  if (proximityBucket(haversineDistance(origin, { latitude: r.latitude, longitude: r.longitude })) === 0) return true;
  return queryNamesRowLocality(query, r);
}

// ─── R1: neighbours that are not the same place ───

const HOUSE_NUMBER = /(?:#\s*|\bno\.?\s*|\bnum(?:ero)?\.?\s*)(\d+[a-z]?)\b/i;

/**
 * Provider types that say the row is one building of a street, not the street
 * (`route`) nor a named venue. Review round 2 (B02): only these rows read a
 * number at the end of their first segment as the house ("Calle Obispo 55"), so
 * a number in a business name ("Café 1830") or a street ("Calle 23") never does.
 */
const SPECIFIC_ADDRESS_TYPES: ReadonlySet<string> = new Set([
  'street_address', 'premise', 'subpremise', 'address', 'secondary_address',
]);

/** Whether the provider said the row is a specific address (a building). */
export function isSpecificAddressRow(r: AddressResult): boolean {
  return SPECIFIC_ADDRESS_TYPES.has(asReceived(r).matchedCategory ?? r.matchedCategory ?? '');
}

/** The house number written in a row ("Calle Cuba #402" → "402"), or null. */
export function houseNumberOf(r: AddressResult): string | null {
  for (const text of [r.place_name, r.address, asReceived(r).place_name, asReceived(r).address]) {
    const m = (text ?? '').match(HOUSE_NUMBER);
    if (m?.[1]) return m[1].toLowerCase();
  }
  // Google's own order before the Edge Function rewrote it: "402 Cuba, La Habana".
  const lead = asReceived(r).address?.match(/^\s*(\d+[a-z]?)\s+[a-záéíóúñ]/i);
  if (lead?.[1]) return lead[1].toLowerCase();
  if (!isSpecificAddressRow(r)) return null;
  for (const text of [r.place_name, r.address, asReceived(r).place_name, asReceived(r).address]) {
    const first = (text ?? '').split(',')[0] ?? '';
    const trail = first.match(/[a-záéíóúñ.]\s+(\d+[a-z]?)\s*$/i);
    if (trail?.[1]) return trail[1].toLowerCase();
  }
  return null;
}

function nameTokens(text: string): string[] {
  return normalizeWords(text).split(' ').filter((t) => t.length > 0);
}

/** A row that is a named establishment, not a street, a corner or an area. */
function isEstablishment(r: AddressResult): boolean {
  if (isStreetRow(r) || isAreaRow(r) || isSpecificAddressRow(r)) return false;
  return independentName(r) !== '';
}

/**
 * Provider types that describe nothing about the kind of place: Google gives
 * them to every venue alongside its real type, so they are no evidence.
 */
const GENERIC_PROVIDER_TYPES: ReadonlySet<string> = new Set([
  'point_of_interest', 'establishment', 'geocode', 'poi', 'place', 'other', 'amenity', 'tourism', 'shop', 'building',
]);

/**
 * Review round 2 (B01): what kind of business the row is, as its source says:
 * our `tricigoCategory`, the provider type mapped to our vocabulary, or the
 * provider type itself when we have no mapping for it ("spa"). Null when the
 * source gave nothing specific.
 */
export function categoryEvidence(r: AddressResult): string | null {
  const raw = asReceived(r);
  const own = r.tricigoCategory ?? null;
  if (own && own !== 'other') return own;
  const type = (raw.matchedCategory ?? r.matchedCategory ?? '').trim().toLowerCase();
  if (!type || GENERIC_PROVIDER_TYPES.has(type)) return null;
  const provider = r.source === 'google' ? 'google' : r.source === 'mapbox' || r.source === 'searchbox' ? 'mapbox' : null;
  const mapped = provider ? mapExternalCategoryToTricigo(provider, type) : null;
  return mapped ?? type;
}

/** Both sources name a kind of place, and the kinds differ (a spa and a hotel). */
function haveDifferentCategories(a: AddressResult, b: AddressResult): boolean {
  const ca = categoryEvidence(a);
  const cb = categoryEvidence(b);
  return !!ca && !!cb && ca !== cb;
}

/**
 * Whether two rows are distinct neighbours that the shared dedupe would wrongly
 * merge: two different house numbers, or two establishments with different
 * names. One name contained in the other ("Hotel Nacional" and "Hotel Nacional
 * de Cuba") is the same place told by two sources.
 */
export function areDistinctNeighbours(a: AddressResult, b: AddressResult): boolean {
  const ha = houseNumberOf(a);
  const hb = houseNumberOf(b);
  if (ha && hb && ha !== hb) return true;
  // Review round 1 (B02): a generic street does not identify a house, so it
  // never stands in for a numbered address next to it.
  if ((ha && !hb && isStreetRow(b)) || (hb && !ha && isStreetRow(a))) return true;
  // Review round 2 (B02): a building the provider typed as an address is never
  // replaced by the generic street it is on.
  if ((isSpecificAddressRow(a) && isStreetRow(b) && !isSpecificAddressRow(b))
      || (isSpecificAddressRow(b) && isStreetRow(a) && !isSpecificAddressRow(a))) return true;
  if (!isEstablishment(a) || !isEstablishment(b)) return false;
  // Review round 2 (B01): two businesses of different kinds are two places,
  // however their names overlap ("Hotel Nacional de Cuba Spa" and the hotel).
  if (haveDifferentCategories(a, b)) return true;
  const na = independentName(a);
  const nb = independentName(b);
  if (isSameText(na, nb)) return false;
  const ta = nameTokens(na);
  const tb = nameTokens(nb);
  // The same place told by two sources: one name is the other with words
  // added at the end ("Hotel Nacional" and "Hotel Nacional de Cuba"). Words
  // added before it name another business inside it ("Spa Hotel Nacional de
  // Cuba"), review round 1 (B01).
  return !isWholeWordPrefix(ta, tb) && !isWholeWordPrefix(tb, ta);
}

/** Whether the tokens `a` start the tokens `b`, word by word. */
function isWholeWordPrefix(a: string[], b: string[]): boolean {
  return a.length > 0 && a.length <= b.length && a.every((t, i) => b[i] === t);
}

/**
 * The shared dedupe (`dedupeSearchResults`), applied to each secondary row only
 * against the primary rows it is not a distinct neighbour of.
 */
export function dedupeKeepingNeighbours(primary: readonly AddressResult[], secondary: readonly AddressResult[]): AddressResult[] {
  return secondary.filter((sec) => {
    const comparable = primary.filter((pri) => !areDistinctNeighbours(pri, sec));
    return dedupeSearchResults(comparable, [sec]).length === 1;
  });
}

/** Dedupe a list within itself, keeping the first of each place. */
function dedupeWithin(rows: readonly AddressResult[]): AddressResult[] {
  const kept: AddressResult[] = [];
  for (const r of rows) {
    if (dedupeKeepingNeighbours(kept, [r]).length === 1) kept.push(r);
  }
  return kept;
}

// ─── Name strength ───

/**
 * 0: the name is the query; 1: the name starts with the query as whole words
 * ("Hotel Nacional" → "Hotel Nacional de Cuba"); 2: anything else.
 */
export function nameMatchTier(r: AddressResult, query: string): number {
  const q = nameTokens(query);
  if (q.length === 0) return 2;
  const name = independentName(r) || r.place_name;
  if (isSameText(name, query)) return 0;
  const n = nameTokens(name);
  if (n.length >= q.length && q.every((t, i) => n[i] === t)) return 1;
  return 2;
}

/**
 * Review round 2 (B01): among names that start with the query, the one that
 * adds fewer words to it comes first ("Hotel Nacional de Cuba" before "Hotel
 * Nacional de Cuba Spa" for "Hotel Nacional"). 0 for any other tier.
 */
function addedWords(r: AddressResult, query: string, tier: number): number {
  if (tier !== 1) return 0;
  return nameTokens(independentName(r) || r.place_name).length - nameTokens(query).length;
}

// ─── Merge ───

export interface MergeInput {
  /** What the rider typed (the category filter and name strength read it). */
  query: string;
  /** The text searched, which may be the main street of an unresolved block. */
  searchedQuery?: string;
  /** Search origin (any point; only a point in Cuba is used). */
  origin?: GeoPoint | null;
  searchBox: readonly AddressResult[];
  pois: readonly AddressResult[];
  streets: readonly AddressResult[];
  nominatim: readonly AddressResult[];
  /** A corner resolved by `find_intersection_point`. */
  corner?: { address: string; latitude: number; longitude: number } | null;
  /** The query asks for a category ("banco"): no name promotion, no corner. */
  categorySearch?: boolean;
}

/** Radius within which a street row only repeats the corner found for the query. */
const CORNER_STREET_RADIUS_M = 100;

/**
 * The final list of the search box: eligible rows of every source, venues
 * before streets, distinct neighbours kept, ranked and capped, with a resolved
 * corner first.
 */
export function mergeAddressResults(input: MergeInput): AddressResult[] {
  const { query } = input;
  const origin = searchOriginInCuba(input.origin ?? null);
  const searched = input.searchedQuery ?? query;
  const keep = (rows: readonly AddressResult[]) =>
    filterCategoryQueryResults(rows, query).filter((r) => isEligibleFreshRow(r) && isNearbyOrNamed(r, origin, query));

  const searchBox = keep(input.searchBox);
  const pois = keep(input.pois).map((r) => ({ ...r, source: 'supabase' as const }));
  const streets = keep(input.streets).map((r) => ({ ...r, source: 'supabase' as const, category: r.category ?? 'street' }));
  const nominatim = keep(input.nominatim).map((r) => ({ ...r, source: 'nominatim' as const }));

  // The first local street is the anchor for provider streets (Calle 23 → Calle 230).
  const anchor = streets[0] ? { latitude: streets[0].latitude, longitude: streets[0].longitude } : null;
  const providerVenues = searchBox.filter((r) => !isProviderStreetResult(r));
  const providerStreets = filterProviderStreetsByLocalAnchor(searchBox.filter(isProviderStreetResult), anchor);
  const osmVenues = nominatim.filter((r) => !isNominatimStreet(r));
  const osmStreets = filterProviderStreetsByLocalAnchor(nominatim.filter(isNominatimStreet), anchor);

  // Venues: the strongest name first (review round 1, B01), so a duplicate never
  // erases the row named like the query; among equally strong names, provider
  // first, then ours, then OSM (the app's precedence for equal duplicates).
  const strength = (r: AddressResult) =>
    input.categorySearch || r.matchReason === 'category_only' || !isEstablishment(r) ? 2 : nameMatchTier(r, query);
  const venueCandidates = [...providerVenues, ...pois, ...osmVenues]
    .map((r, i) => ({ r, i, tier: strength(r) }))
    .map((x) => ({ ...x, extra: addedWords(x.r, query, x.tier) }))
    .sort((x, y) => x.tier - y.tier || x.extra - y.extra || x.i - y.i)
    .map((x) => x.r);
  const venues = dedupeWithin(venueCandidates);
  // Streets: surveyed corners ahead of provider streets that repeat them.
  const streetRows = dedupeKeepingNeighbours(venues, dedupeWithin([...streets, ...providerStreets, ...osmStreets]));

  let merged = [...venues, ...streetRows].map((r) => ({
    ...r,
    specificity: r.specificity ?? computeSpecificity(r.place_name),
  }));

  const corner = !input.categorySearch && input.corner && usablePosition(input.corner.latitude, input.corner.longitude)
    ? {
        address: input.corner.address,
        place_name: input.corner.address,
        latitude: input.corner.latitude,
        longitude: input.corner.longitude,
        category: CORNER_CATEGORY,
        source: 'supabase' as const,
        specificity: 1,
      }
    : null;
  if (corner) {
    // A street hit next to the corner only repeats it; a business there stays.
    merged = merged.filter((r) => !(isStreetRow(r) && haversineDistance(r, corner) <= CORNER_STREET_RADIUS_M));
  }

  const normalizedQuery = stripAccents(searched.toLowerCase().trim());
  const ranked = rankSearchResults(merged, normalizedQuery, origin);

  // Within a proximity bucket, the venue whose name is the query wins, then a
  // name that starts with it as whole words, then the ranking.
  const bucketOf = (r: AddressResult) =>
    origin ? proximityBucket(haversineDistance(origin, { latitude: r.latitude, longitude: r.longitude })) : 0;
  const promoted = ranked
    .map((r, i) => ({
      r,
      i,
      bucket: bucketOf(r),
      tier: strength(r),
    }))
    .map((x) => ({ ...x, extra: addedWords(x.r, query, x.tier) }))
    .sort((a, b) => a.bucket - b.bucket || a.tier - b.tier || a.extra - b.extra || a.i - b.i)
    .map((x) => x.r);

  const cap = searchResultCap(query);
  const capped = capSearchResults(promoted, corner ? cap - 1 : cap, pois, !origin);
  return corner ? [corner, ...capped] : capped;
}
