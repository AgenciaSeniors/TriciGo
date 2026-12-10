// ============================================================
// search-places-google / _shared / google.ts
//
// Thin client for the Google Places Autocomplete (New) API. Normalizes
// the response into our SearchBoxResult shape so the EF can drop in
// alongside Mapbox SearchBox results in the unified search pipeline.
//
// API docs: https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
//
// Why "New" (v1) vs the legacy autocomplete:
//   - Pricing model: session-based — better for our use case where the
//     user types ~5-10 chars before selecting
//   - Returns lat/lng INLINE in the autocomplete response (legacy required
//     a separate Place Details call → 2× the cost)
//   - Modern REST instead of legacy XML/JSON-P
// ============================================================

import { cleanPlaceName, cubanStreetLine, hasPlusCode, houseBehindStreet, isSameText, nearText, tidySegments } from './address-text.ts';

export interface SearchBoxResult {
  latitude: number;
  longitude: number;
  address: string;
  place_name: string;
  specificity?: number;       // 0-1, derived from result confidence
  matchedCategory?: string | null;
  source: 'google' | 'mapbox' | 'supabase';
  external_place_id?: string; // Google place_id, retained indefinitely per TOS
  /** TG-105: Google's address was a Plus code; no Cuban street line could be built for it. */
  addressNeedsStreet?: boolean;
}

/** One part of a Google address ("Cuba" as `route`, "402" as `street_number`). */
export interface AddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

/**
 * The name and the address of a Google place for a Cuban reader (TG-105).
 *
 * Google says which word is the street (the `route` component), so nothing is
 * guessed from the text: "402 Cuba" is written "Calle Cuba #402" because its
 * route is Cuba, and "18 Plantas, Avenida XX Aniversario" stays because its
 * route is the avenue. The postal code goes out by its component too.
 *
 * A venue (`establishment`, `point_of_interest`) keeps its name whatever it
 * looks like: "212 Cafe", "304 O'Reilly". Any other row whose name is a number
 * and its own street is an address, named like its address.
 *
 * `needsStreet`: a Plus code stood for a street Google does not know.
 */
export function cubanPlaceText(place: {
  mainText: string;
  formattedAddress: string;
  addressComponents: AddressComponent[];
  types: string[];
}): { name: string; address: string; needsStreet: boolean } {
  const component = (type: string) => place.addressComponents.find((c) => c.types?.includes(type));
  const route = component('route');
  const streets = [route?.longText, route?.shortText];
  const postalCode = component('postal_code')?.longText?.trim();
  const address = tidySegments(place.formattedAddress)
    .map((s) => (postalCode && (s === postalCode || s.endsWith(` ${postalCode}`)) ? s.slice(0, -postalCode.length).trim() : s))
    .filter(Boolean)
    .map((s) => houseBehindStreet(s, streets))
    .join(', ');
  const isVenue = place.types.some((t) => t === 'establishment' || t === 'point_of_interest');
  const name = cleanPlaceName(place.mainText, place.formattedAddress);
  return {
    name: isVenue ? name : houseBehindStreet(name, streets),
    address,
    needsStreet: hasPlusCode(place.formattedAddress) && !route,
  };
}

export interface GooglePlacesConfig {
  apiKey: string;
  /** Cuba bbox restriction: only return Cuban places */
  cubaBbox?: {
    low: { latitude: number; longitude: number };
    high: { latitude: number; longitude: number };
  };
}

/**
 * Default Cuba bbox: roughly Pinar del Río → Guantánamo + Isla de la
 * Juventud. Same bbox we use for OSM extracts.
 */
export const CUBA_BBOX = {
  low: { latitude: 19.5, longitude: -85.0 },
  high: { latitude: 23.5, longitude: -74.0 },
};

/**
 * Cuba as search sees it: CUBA_BBOX plus the 0.2° margin of the post-fetch
 * check below. The same box as search_pois_smart (00696) and
 * searchOriginInCuba in @tricigo/utils.
 */
export const CUBA_SEARCH_BOUNDS = { minLat: 19.3, maxLat: 23.7, minLng: -85.2, maxLng: -73.8 } as const;

/**
 * The request's proximity when it is a finite point inside Cuba, otherwise
 * null. A proximity outside Cuba (a relative booking from abroad, a GPS
 * abroad) means no proximity: locationRestriction to Cuba, instead of a
 * 25 km bias around Miami whose results the bbox check then drops
 * (QA R5-07). The body is untrusted JSON, so the shape is checked here.
 */
export function cubaProximity(p: unknown): { latitude: number; longitude: number } | null {
  if (!p || typeof p !== 'object') return null;
  const { latitude, longitude } = p as { latitude?: unknown; longitude?: unknown };
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const b = CUBA_SEARCH_BOUNDS;
  if (latitude < b.minLat || latitude > b.maxLat || longitude < b.minLng || longitude > b.maxLng) return null;
  return { latitude, longitude };
}

/**
 * Calls Google Places Autocomplete (New) API and returns normalized results.
 * Throws on network errors or non-2xx HTTP responses (caller handles fallback).
 *
 * Restricts to Cuba via `locationRestriction` so we don't pay for global
 * results we'll never use (and to align with our user base).
 *
 * sessionToken (recommended): when present, this token must be sent on every
 * Autocomplete call within a single user's typeahead session AND on the
 * subsequent Place Details call. Google then bills the entire session as
 * a single "Autocomplete - Per Session" SKU (~$2.83/1k) instead of
 * per-character ("Autocomplete - Per Request" ~$2.83/1k × N chars) +
 * Place Details ($5/1k). Caller is responsible for generating + reusing
 * the token across the lifetime of one search session.
 */
export async function googlePlacesAutocomplete(
  query: string,
  config: GooglePlacesConfig,
  proximity?: { latitude: number; longitude: number },
  limit: number = 10,
  sessionToken?: string,
): Promise<SearchBoxResult[]> {
  const url = 'https://places.googleapis.com/v1/places:autocomplete';

  const body: Record<string, unknown> = {
    input: query,
    languageCode: 'es',
    regionCode: 'CU',
  };

  if (sessionToken) {
    body.sessionToken = sessionToken;
  }

  // Google Places API (New) rejects requests that set BOTH locationBias and
  // locationRestriction with HTTP 400 INVALID_ARGUMENT:
  //   "At most one of location_bias or location_restriction must be set."
  //
  // Bug discovered 2026-05-25 — version 3 (and earlier) always set
  // locationRestriction to Cuba bbox + ALSO set locationBias when proximity
  // was provided, so every client search with GPS coords failed silently
  // (caught by EF, fallback to mapbox, no cache/counter increment).
  //
  // Resolution: when we know the user's GPS coords, prefer locationBias
  // (gives better relevance for nearby venues). When we don't, fall back to
  // locationRestriction with the full Cuba bbox. The post-fetch sanity check
  // below (lines ~165) still drops any result outside Cuba in case Google
  // bends the bias and returns something close to the border.
  if (proximity) {
    // Tier 1.6 R1 (2026-05-27) — radius 5km → 25km:
    //
    // 5km was too tight for national use across Cuba. The bug we were
    // chasing: a user in Vedado searching "Paladar X" in Playa (~10km
    // away) would see it ranked off the top-10 list because the strong
    // 5km bias buried far-but-relevant venues. 25km comfortably covers
    // Habana metro (Centro Habana → Playa, Vedado → Cojimar) and the
    // immediate surroundings of every major Cuban city (Santiago,
    // Camagüey, Holguín, etc.).
    //
    // locationBias is preference, not exclusion — Google will still
    // include faraway results (e.g. an exact-name match in another
    // province) but rank them below the biased zone. That's the right
    // trade-off for "search where I am".
    body.locationBias = {
      circle: {
        center: {
          latitude: proximity.latitude,
          longitude: proximity.longitude,
        },
        radius: 25000, // 25km — covers Cuban metropolitan areas
      },
    };
  } else {
    body.locationRestriction = {
      rectangle: config.cubaBbox ?? CUBA_BBOX,
    };
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': config.apiKey,
      // Field mask: ask only for fields we need (cheaper billing tier)
      'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.types',
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google Places API ${resp.status}: ${errText.slice(0, 300)}`);
  }

  const data = await resp.json() as {
    suggestions?: Array<{
      placePrediction?: {
        placeId?: string;
        text?: { text?: string };
        structuredFormat?: {
          mainText?: { text?: string };
          secondaryText?: { text?: string };
        };
        types?: string[];
      };
    }>;
  };

  // The Autocomplete (New) response does NOT include coordinates directly
  // — to get lat/lng we need to call Place Details for each. To keep
  // costs down, we batch the top N picks via Places (New) "Place Details"
  // with just the location field.
  const suggestions = (data.suggestions ?? []).slice(0, limit);
  if (suggestions.length === 0) return [];

  // Fetch details (lat/lng) for each in parallel. Field mask limits to
  // just `location` so this stays in the cheap "Basic" tier.
  //
  // PR I (2026-05-25): "Hotel Boutique Malecon 663" not appearing in search.
  // Place Details previously failed silently — a placeId returned by
  // Autocomplete that hits a transient 429/5xx on the details call was
  // dropped as `null` with no record of which placeId or why. We now log
  // each failure (`[search-places-google] place_details_fail`) so QA can
  // correlate "Google found this name" vs "it disappeared from UI".
  // Behaviour is unchanged — still returns null on fail.
  const details = await Promise.all(
    suggestions.map(async (sug) => {
      const placeId = sug.placePrediction?.placeId;
      const mainText = sug.placePrediction?.structuredFormat?.mainText?.text ?? '';
      if (!placeId) {
        console.warn('[search-places-google] place_details_skip reason=no_place_id mainText=%s', mainText);
        return null;
      }
      try {
        // sessionToken (when present) ties this Place Details lookup to the
        // same billable session as the preceding Autocomplete calls. Without
        // it, Google bills this as a standalone Place Details Basic call
        // ($5/1k) on top of any per-request Autocomplete charges.
        //
        // languageCode/regionCode: the address shown to the rider comes from
        // THIS call, not from the autocomplete one. Without them Google answered
        // "Vedado, Havana, Cuba" (QA R3-04).
        const detailsParams = new URLSearchParams({ languageCode: 'es', regionCode: 'CU' });
        if (sessionToken) detailsParams.set('sessionToken', sessionToken);
        const detailsUrl = `https://places.googleapis.com/v1/places/${placeId}?${detailsParams.toString()}`;
        const detailsResp = await fetch(
          detailsUrl,
          {
            headers: {
              'X-Goog-Api-Key': config.apiKey,
              // addressComponents: the same "Essentials" billing tier as the other two.
              'X-Goog-FieldMask': 'location,formattedAddress,addressComponents',
            },
          },
        );
        if (!detailsResp.ok) {
          const errBody = await detailsResp.text().catch(() => '');
          console.warn(
            '[search-places-google] place_details_fail placeId=%s status=%d mainText=%s err=%s',
            placeId, detailsResp.status, mainText, errBody.slice(0, 200),
          );
          return null;
        }
        const d = await detailsResp.json() as {
          location?: { latitude?: number; longitude?: number };
          formattedAddress?: string;
          addressComponents?: AddressComponent[];
        };
        if (!d.location?.latitude || !d.location?.longitude) {
          console.warn(
            '[search-places-google] place_details_fail placeId=%s reason=no_location mainText=%s',
            placeId, mainText,
          );
          return null;
        }
        return {
          placeId,
          lat: d.location.latitude,
          lng: d.location.longitude,
          formattedAddress: d.formattedAddress ?? '',
          addressComponents: Array.isArray(d.addressComponents) ? d.addressComponents : [],
          mainText,
          secondaryText: sug.placePrediction?.structuredFormat?.secondaryText?.text ?? '',
          types: sug.placePrediction?.types ?? [],
        };
      } catch (e) {
        console.warn(
          '[search-places-google] place_details_throw placeId=%s mainText=%s err=%s',
          placeId, mainText, String(e instanceof Error ? e.message : e),
        );
        return null;
      }
    }),
  );

  const results: SearchBoxResult[] = [];
  for (const d of details) {
    if (!d) continue;
    // Sanity: confirm within Cuba bbox (Google may bend the restriction).
    //
    // Tier 1.6 R5 (2026-05-27) — widened bounds with ±0.2° margin (~20km):
    //   - lat: 19.5/23.5 → 19.3/23.7
    //   - lng: -85.0/-74.0 → -85.2/-73.8
    //
    // Why: Google occasionally returns coords slightly outside the
    // canonical Cuba bbox for coastal venues (cayos on the edge,
    // marinas, coastal hotels). The previous strict bounds silently
    // dropped these legitimate Cuban places. The margin still keeps
    // results within the ocean/cayos around Cuba (no risk of bleeding
    // into Bahamas, Caymans, etc. as actual settlements there are
    // hundreds of km outside Cuba's coordinates).
    //
    // PR I (2026-05-25): log rejections so we notice when a real Cuban
    // venue is being silently dropped. Behaviour unchanged.
    if (d.lat < CUBA_SEARCH_BOUNDS.minLat || d.lat > CUBA_SEARCH_BOUNDS.maxLat || d.lng < CUBA_SEARCH_BOUNDS.minLng || d.lng > CUBA_SEARCH_BOUNDS.maxLng) {
      console.warn(
        '[search-places-google] bbox_reject placeId=%s mainText=%s lat=%f lng=%f',
        d.placeId, d.mainText, d.lat, d.lng,
      );
      continue;
    }

    // TG-105: Google's text is cleaned before it is cached. A row that was
    // only a Plus code has no text yet: withCubanStreetLines names it by its
    // corner or drops it.
    const matchedCategory = pickMatchedCategory(d.types);
    const { name, address, needsStreet } = cubanPlaceText(d);
    if (!address && !name && !needsStreet) {
      console.warn('[search-places-google] no_text placeId=%s', d.placeId);
      continue;
    }
    const row: SearchBoxResult = {
      latitude: d.lat,
      longitude: d.lng,
      // Empty only until withCubanStreetLines runs, for a row that was a Plus code.
      address: address || (needsStreet ? '' : name),
      place_name: name || address,
      specificity: 0.95, // Google results are high-confidence by default
      matchedCategory,
      source: 'google',
      external_place_id: d.placeId,
    };
    if (needsStreet) row.addressNeedsStreet = true;
    results.push(row);
  }

  return results;
}

/** The `get_nearest_cross_streets` RPC as the EF calls it (service role). */
export type CrossStreetsRpc = (lat: number, lng: number) => Promise<{
  main_street?: string | null;
  cross_streets?: string[] | null;
  municipality?: string | null;
} | null>;

/**
 * TG-105: give every row whose Google address was a Plus code the Cuban
 * street line of its own point ("X e/ Y y Z" or "X y Y", then the
 * municipality), from our surveyed `street_intersections`, in front of what
 * Google's address did say ("La Habana"). A row for which no
 * corner is found says "Cerca de <town>" and keeps the `addressNeedsStreet`
 * flag, so the app can still try; the bare town would be kept by the ride as
 * if it were the address, and the server turns "Cerca de …" into the real
 * corner (00546), also for the apps that do not know the flag. A row with no
 * text and no corner (a bare Plus code far from every street) is dropped.
 * Never throws: a failed lookup counts as no corner.
 */
export async function withCubanStreetLines(
  results: SearchBoxResult[],
  lookup: CrossStreetsRpc,
): Promise<SearchBoxResult[]> {
  const unresolved = (r: SearchBoxResult): SearchBoxResult | null => {
    // A venue without any address text is still found by its name.
    if (!r.address && r.place_name) return { ...r, address: r.place_name };
    if (!r.address) {
      console.warn('[search-places-google] plus_code_only placeId=%s', r.external_place_id);
      return null;
    }
    const address = nearText(r.address);
    return { ...r, address, place_name: r.place_name === r.address ? address : r.place_name };
  };
  const rows = await Promise.all(results.map(async (r) => {
    if (!r.addressNeedsStreet) return r;
    try {
      const row = await lookup(r.latitude, r.longitude);
      const main = row?.main_street?.trim();
      const crosses = (row?.cross_streets ?? []).filter((c): c is string => typeof c === 'string');
      if (!main || crosses.length === 0) return unresolved(r);
      const street = cubanStreetLine(main, crosses);
      if (street === main) return unresolved(r);
      const municipality = row?.municipality?.trim() ?? '';
      const left = tidySegments(r.address);
      const town = left.some((s) => isSameText(s, municipality)) ? '' : municipality;
      const address = [street, town, ...left].filter(Boolean).join(', ');
      const named = r.place_name && r.place_name !== r.address;
      const next: SearchBoxResult = { ...r, address, place_name: named ? r.place_name : address };
      delete next.addressNeedsStreet;
      return next;
    } catch (e) {
      console.warn('[search-places-google] street_line_fail placeId=%s err=%s', r.external_place_id, String(e instanceof Error ? e.message : e));
      return unresolved(r);
    }
  }));
  return rows.filter((r): r is SearchBoxResult => r !== null);
}

/**
 * Google place types that mean "an area", not "a point". Picking one of these
 * makes the app ask the rider to place the pin. DUPLICATE of the Google part
 * of ZONE_LEVEL_CATEGORIES in packages/utils/src/addressSearch.ts (Deno cannot
 * import @tricigo/utils). Keep them in sync.
 */
const ZONE_TYPES: ReadonlySet<string> = new Set([
  'locality', 'sublocality', 'sublocality_level_1', 'sublocality_level_2',
  'sublocality_level_3', 'sublocality_level_4', 'sublocality_level_5',
  'neighborhood', 'political', 'colloquial_area', 'postal_code', 'country',
  'administrative_area_level_1', 'administrative_area_level_2',
  'administrative_area_level_3', 'administrative_area_level_4',
  'administrative_area_level_5', 'administrative_area_level_6',
  'administrative_area_level_7',
]);

/** The most specific zone type when there is one, else Google's first type.
 *  `political` is the weakest zone type, so a named level wins over it.
 *  Google's order is not stable: for Vedado it listed `political` first on
 *  2026-11-09 and `geocode` first an hour later, and keeping only types[0]
 *  stopped the "Es una zona amplia" pin check (QA R3-05). */
export function pickMatchedCategory(types: string[]): string | null {
  const zone = types.find((t) => ZONE_TYPES.has(t) && t !== 'political')
    ?? types.find((t) => ZONE_TYPES.has(t));
  return zone ?? types[0] ?? null;
}

/**
 * Bump when a cached result would differ under the current code, so old
 * entries stop being served. v2 (2026-11-20): Spanish addresses (R3-04) and
 * zone types (R3-05). Unversioned entries simply expire.
 */
const CACHE_KEY_VERSION = 'v3'; // v3 (TG-105): Plus codes and Google's address order cleaned

/**
 * Compute a cache key from query + optional proximity. Proximity is
 * rounded to 2 decimals (~1km) so we don't fragment the cache on tiny
 * GPS jitters.
 */
export async function computeCacheKey(
  query: string,
  proximity: { latitude: number; longitude: number } | null,
): Promise<{ hash: string; proximityKey: string | null }> {
  const normalizedQuery = query.trim().toLowerCase();
  const proximityKey = proximity
    ? `${proximity.latitude.toFixed(2)},${proximity.longitude.toFixed(2)}`
    : null;
  const input = `${CACHE_KEY_VERSION}|${normalizedQuery}|${proximityKey ?? ''}`;
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return { hash, proximityKey };
}
