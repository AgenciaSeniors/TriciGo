import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { View, TextInput, Pressable, ActivityIndicator, ScrollView, Animated, Keyboard, UIManager, findNodeHandle, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestKeyboardFor, scheduleAutoFocus } from '../lib/autoFocusInput';
import { presetAddress } from '../lib/presetAddress';
import { Text } from '@tricigo/ui/Text';
import { SEARCH_CATEGORIES, searchAddress, searchOriginInCuba, reverseGeocode, reverseGeocodeStructured, HAVANA_PRESETS, ALL_PRESETS, trackEvent, triggerSelection, haversineDistance, proximityBucket, usablePosition, fuzzyMatch, stripAccents, enrichWithCrossStreets, shouldEnrichResult, parseCubanAddress, parseCornerQuery, bareStreetName, isZoneLevelResult, lookupIntersectionPoint, suggestCrossStreetsSupabase, searchPoisSupabase, searchStreetsSupabase, searchResultEmoji, searchResultA11yLabel, searchAddressUnified, newSessionToken, dedupeSearchResults, SEARCH_DEBOUNCE_MS, rankSearchResults, searchResultCap, capSearchResults, placeWrittenByName, findNearestPreset, historyMatchesQuery, isProviderStreetResult, filterProviderStreetsByLocalAnchor, resolveFixedPlaces, completeAddress, pickedLabel, savedPlaceLabel, usableStoredAddress, categoryQueryCategories, filterCategoryQueryResults, withoutPlacesShown } from '@tricigo/utils';
import { SourceAttribution, inferAttributionSource } from '@tricigo/ui';
import { isLargeText } from '@tricigo/ui/largeText';
import { getSupabaseClient } from '@tricigo/api';
import type { GeoPoint, AddressSearchResult, SearchBoxResult, SearchOutcome } from '@tricigo/utils';
import type { SavedLocation } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { useTokens } from '@/hooks/useTokens';
import { useShownAddress } from '@/lib/useShownAddress';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { ConnectionNotice } from './ConnectionNotice';
import { PartnerPlacesCarousel } from './PartnerPlacesCarousel';
import { colors, darkColors, subtleText } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import type { RecentAddress } from '@/services/recentAddresses';
import type { PredictedDestination } from '@tricigo/utils';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import { SKELETON_OPACITY } from '@tricigo/ui/Skeleton';
import { oneLineText } from '@tricigo/ui/oneLineText';
import { getCachedResults, setCachedResults } from '@/services/geocodeCache';
import { HISTORY_SLOTS, searchRowKeys, selectSearchRows, visibleRowCap } from '@/lib/searchRowSelection';
import { lastKnownFix, newFix } from '@/lib/latestPosition';

/** Skeleton placeholder rows shown while searching */
function SkeletonRows() {
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const bar = colors.skeleton[resolvedScheme === 'dark' ? 'dark' : 'light'];
  const anim = useRef(new Animated.Value(SKELETON_OPACITY.max)).current;
  const still = useMotionLevel() === 'basic';
  useEffect(() => {
    if (still) {
      anim.setValue(SKELETON_OPACITY.max);
      return;
    }
    const loop = Motion.loop(
      Animated.sequence([
        Motion.timing(anim, { toValue: SKELETON_OPACITY.min, duration: 700, useNativeDriver: true }),
        Motion.timing(anim, { toValue: SKELETON_OPACITY.max, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim, still]);

  return (
    <>
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={`skel-${i}`}
          style={{ opacity: anim, paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'row', alignItems: 'center' }}
        >
          <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: bar }} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <View style={{ height: 12, backgroundColor: bar, borderRadius: 4, width: `${85 - i * 15}%` as any }} />
            <View style={{ height: 10, backgroundColor: bar, borderRadius: 4, width: `${60 - i * 10}%` as any, marginTop: 6 }} />
          </View>
        </Animated.View>
      ))}
    </>
  );
}

/**
 * Category quick-searches for the idle sheet. The `term` stays SPANISH no
 * matter the UI language: `search_pois_smart`'s category detection speaks
 * Cuban Spanish, and the term is a query, not copy. Labels translate.
 */
const CATEGORY_ICONS = {
  hospitals: 'medkit-outline',
  pharmacies: 'bandage-outline',
  restaurants: 'restaurant-outline',
  hotels: 'bed-outline',
  parks: 'leaf-outline',
  terminals: 'bus-outline',
  banks: 'card-outline',
  cafes: 'cafe-outline',
} as const;

const near25km = (a: GeoPoint, b: GeoPoint) => proximityBucket(haversineDistance(a, b)) === 0;

// The seven-day cache is keyed by words alone, so its rows can be of another
// city. They go through the same nearby band as web, without overwriting the
// list for the next city. Rows asked for from around here (`askedFrom`) all
// stay: the nearest hospital of a rural area can be farther than that band, and
// the search with a connection lists it from this same point.
function nearbySavedPlaces(rows: AddressSearchResult[], here: GeoPoint, askedFrom: GeoPoint | null): AddressSearchResult[] {
  const sameArea = !!askedFrom && near25km(askedFrom, here);
  return rows.flatMap((row) => {
    const point = usablePosition(row.latitude, row.longitude);
    if (!point || !(sameArea || near25km(here, point))) return [];
    return [{ row, distance: haversineDistance(here, point) }];
  }).sort((a, b) => a.distance - b.distance).map(({ row }) => row);
}

/** The saved position and the one of the GPS, some metres apart, find the same places. */
const SAME_POSITION_M = 500;
const isSamePosition = (a: GeoPoint | null, b: GeoPoint | null) => (a && b ? haversineDistance(a, b) < SAME_POSITION_M : a === b);

/** "hotel" and "hoteles": two category searches that ask for the same kind of place. */
function sameCategory(a: string | undefined, b: string): boolean {
  const before = categoryQueryCategories(a);
  const now = categoryQueryCategories(b);
  return !!before && !!now && before.size === now.size && [...now].every((c) => before.has(c));
}

/** A search nobody answered, and where the rows that stand in for its answer come from. */
interface FailedSearch {
  text: string;
  /** Where the rows in the list were asked from. Null: all of Cuba, or an older version did not say. */
  askedFrom: GeoPoint | null;
  /** The rows still in memory when the list shows the ones on disk. */
  kept: AddressSearchResult[];
  keptFrom: GeoPoint | null;
}

interface AddressSearchInputProps {
  placeholder?: string;
  /** Rider's current position. Drives the proximity-aware "Lugares
   *  populares" chips; without it the section hides — Havana presets
   *  hardcoded for someone standing in Santiago were worse than nothing. */
  near?: GeoPoint | null;
  selectedAddress?: string | null;
  /** 00537: `meta.confirmPin` marks a selection that resolved a STREET ADDRESS
   *  (not a named POI) from any search source — external geocoders mis-pin
   *  Cuban addresses (incident b428022b) and the local street DB is
   *  OSM-derived, so neither is trusted blindly. The caller should ask the
   *  user to confirm the pin on the map before booking to that point.
   *  Saved/recent/prediction selections never set it.
   *  `meta.zoneLike` marks a ZONE row (neighbourhood/municipality) from an
   *  external provider — it always sets `confirmPin` too, and the caller can
   *  show a "zona amplia" prompt instead of the generic one.
   *  `meta.notes` carries the details saved with a place (home/work/recents). */
  onSelect: (
    address: string,
    location: GeoPoint,
    /** `fromGps`: "Usar mi ubicación". It is where the phone was, not a place the rider named (TG-355). */
    meta?: { confirmPin?: boolean; zoneLike?: boolean; notes?: string; fromGps?: boolean },
  ) => void;
  /** User's saved locations from customer profile */
  savedLocations?: SavedLocation[];
  /** Recently used addresses from AsyncStorage */
  recentAddresses?: RecentAddress[];
  /** Predicted destinations based on ride history */
  predictions?: PredictedDestination[];
  /** Show "Use my location" option (for pickup only) */
  showUseMyLocation?: boolean;
  /** Callback to open the "pick on map" screen */
  onPickOnMap?: () => void;
  /** When true, component starts expanded with suggestions visible */
  autoExpand?: boolean;
  /** Focus the field and open the keyboard when it mounts. For a search the
   *  rider just opened on purpose: they came to type (QA R3-03). */
  autoFocus?: boolean;
  /** Words the rider already said on another screen: they are searched when it opens. */
  initialQuery?: string;
  /** Offer the fixed Casa / Trabajo slots at the top of the idle panel (an
   *  empty slot links to the saved-places screen). Off inside that screen. */
  showFixedPlaces?: boolean;
}

function AddressSearchInputInner({
  placeholder,
  near: rawNear,
  selectedAddress,
  onSelect,
  savedLocations = [],
  recentAddresses = [],
  predictions = [],
  showUseMyLocation = false,
  onPickOnMap,
  autoExpand = false,
  autoFocus = false,
  initialQuery,
  showFixedPlaces = true,
}: AddressSearchInputProps) {
  const near = useMemo(() => searchOriginInCuba(rawNear), [rawNear]);
  const { t } = useTranslation('rider');
  // TG-105: stored addresses (recents, saved places, predictions) may predate
  // the cleaning of provider text. Shown cleaned; never a Plus code or a raw
  // coordinate.
  const { shownAddress, shownName } = useShownAddress();
  // TG-105: a suggestion that is the same place as a row of Recientes (the
  // same clean text, a few metres apart) is not listed twice.
  const idlePredictions = useMemo(
    () => withoutPlacesShown(predictions, recentAddresses.slice(0, 5)),
    [predictions, recentAddresses],
  );
  const placeNames = {
    home: t('common:profile.location_kind_home', { defaultValue: 'Casa' }),
    work: t('common:profile.location_kind_work', { defaultValue: 'Trabajo' }),
  };
  const inputRef = useRef<TextInput>(null);
  // focus() after mount, not the TextInput autoFocus prop: when the field
  // mounts in the same frame as the sheet that holds it, Android often skips
  // opening the keyboard for autoFocus (QA R3-03: mInputShown=false). The
  // add-stop search still lost it on the first try, so it asks for the
  // keyboard again while the field is focused but the keyboard is not up,
  // never blurring it (scheduleAutoFocus, QA R7-01).
  useEffect(() => {
    if (!autoFocus) return;
    return scheduleAutoFocus(
      () => {
        const input = inputRef.current;
        if (!input) return null;
        return {
          focus: () => input.focus(),
          isFocused: () => input.isFocused(),
          requestKeyboard: () =>
            requestKeyboardFor(input, {
              findNodeHandle: (x) => findNodeHandle(x as TextInput),
              dispatchViewManagerCommand: (tag, command, args) => UIManager.dispatchViewManagerCommand(tag, command, args),
            }),
        };
      },
      () => Keyboard.isVisible(),
    );
  }, [autoFocus]);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const [query, setQuery] = useState('');
  const [receivedResults, setResults] = useState<AddressSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isExpanded, setIsExpanded] = useState(autoExpand);
  const [isLocating, setIsLocating] = useState(false);
  const [geocodeError, setGeocodeError] = useState<string | null>(null);
  /** The last search got no answer: `results` are the ones saved from an earlier one, or none (TG-408). */
  const [failedSearch, setFailedSearch] = useState<FailedSearch | null>(null);
  const searchFailed = failedSearch !== null;
  /** A row at the end of `results` has to be seen, so the history does not take its place (see visibleRowCap). */
  const [historyApart, setHistoryApart] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastQueryRef = useRef<string>('');
  /** Bumped when the rider picks, types or clears, and on unmount: an answer asked before that is not theirs any more. */
  const selectGenRef = useRef(0);
  /** A place was picked and the rider has not gone back to the field: a second tap picks nothing. */
  const pickedRef = useRef(false);
  /** True once a search for the CURRENT query has settled. Gates the empty
   *  state: without it "No se encontraron resultados" flashed between the
   *  moment a stale search cleared `isSearching` and the moment the new one
   *  answered (CLAUDE.md canon for the four search components). */
  const hasSearchedRef = useRef(false);
  // PR C of POI parity — Google Places session token. Generated lazily on
  // the first keystroke and reused for every keystroke + the Place Details
  // lookup until the user selects, clears, or empties the input. Bills the
  // entire typeahead as one "Autocomplete - Per Session" SKU instead of N
  // per-request charges (see newSessionToken docs).
  const sessionTokenRef = useRef<string | null>(null);
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null);
  // Frequent destinations (from ride history) used as a soft ranking prior:
  // results near a zone the rider visits often get a small in-bucket nudge.
  const frequentZonesRef = useRef<{ latitude: number; longitude: number }[]>([]);
  useEffect(() => {
    frequentZonesRef.current = predictions.map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
  }, [predictions]);

  // Resolve the rider's location for proximity-biased search. Two stages so a
  // null fix never silently biases search to Havana (Bug 1a): (1) instant
  // AsyncStorage 'last_known_location' read, (2) fresh GPS — last-known then a
  // current fix — which overrides the cache and is persisted back. Without the
  // getCurrentPositionAsync fallback, getLastKnownPositionAsync often resolves
  // null on a cold start in a province, leaving every search Havana-centered.
  // Mirrors ConfirmLocationScreen's two-stage acquisition.
  useEffect(() => {
    let cancelled = false;
    let hasFreshFix = false;

    // Stage 1 — cache (instant). Don't clobber a fresh fix if Stage 2 won.
    AsyncStorage.getItem('last_known_location').then((raw) => {
      if (cancelled || hasFreshFix || !raw) return;
      try {
        const { latitude, longitude } = JSON.parse(raw);
        const origin = searchOriginInCuba({ latitude, longitude });
        if (origin) setUserLocation((prev) => prev ?? origin);
      } catch { /* malformed */ }
    }).catch(() => {});

    // Stage 2 — fresh GPS (overrides cache when it resolves)
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status !== 'granted' || cancelled) return;
        let pos = await lastKnownFix();
        if (!pos) {
          pos = await newFix({ accuracy: Location.Accuracy.Balanced });
        }
        if (!pos || cancelled) return;
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
        // A fresh fix abroad clears a Cuban cache, including a late cache read.
        hasFreshFix = true;
        setUserLocation(searchOriginInCuba({ latitude, longitude }));
        AsyncStorage.setItem(
          'last_known_location',
          JSON.stringify({ latitude, longitude }),
        ).catch(() => {});
      } catch { /* silent — keep cache or stay null (neutral nationwide search) */ }
    })();

    return () => { cancelled = true; };
  }, []);

  // Debounced search with cache + offline fallback
  const handleTextChange = useCallback((text: string) => {
    setQuery(text);
    lastQueryRef.current = text;
    hasSearchedRef.current = false;
    selectGenRef.current++;
    pickedRef.current = false;
    setIsLocating(false);

    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    // Cancel any in-flight search so a slow earlier response can't land
    // after — and overwrite — the results for what the user types next.
    abortRef.current?.abort();

    if (text.trim().length < 1) {
      setResults([]);
      setIsSearching(false);
      setFailedSearch(null);
      // Empty/short input ends the typeahead session. Drop the token so
      // the next keystroke starts a fresh billable session.
      sessionTokenRef.current = null;
      return;
    }

    // Lazy-init the session token on the first non-empty keystroke. Reused
    // for every subsequent debounced call until select/clear.
    if (sessionTokenRef.current === null) {
      sessionTokenRef.current = newSessionToken();
    }

    // searchFailed stays as it was until this search settles, so its notice
    // does not blink at every key while there is no connection.
    setIsSearching(true);
    // After a pick the panel is closed and the field can still have the focus.
    setIsExpanded(true);
    const controller = new AbortController();
    abortRef.current = controller;
    // The words are not enough: the same ones typed again, or a second tap on
    // "Reintentar", start another search, and the aborted one ends as if the
    // network had failed.
    const replaced = () => controller.signal.aborted || lastQueryRef.current !== text;
    debounceRef.current = setTimeout(async () => {
      if (replaced()) return;
      // What the copies in memory had, for a search nobody answered.
      let kept: AddressSearchResult[] = [];
      try {
        // TG-105: a search that is only a category word ("banco", the
        // "Bancos" quick search) asks for that kind of place, and every
        // source also answers it by name ("Banco de Sangre", the street
        // "Blanco"). Each source keeps its rows of the category before the
        // dedupe below, and nothing that answers by name only is added after
        // it. A category word is not an address either.
        const categorySearch = categoryQueryCategories(text) !== null;

        // ── Cuban address parsing (e.g. "Castillo e/ Fernandina y Pila") ──
        const cubanParsed = categorySearch ? null : parseCubanAddress(text);

        // Partial → suggest cross-streets in real-time.
        //
        // These rows are TEXT COMPLETIONS, not places: `suggest_cross_streets`
        // returns street names with no geometry. They carry needsResolution so
        // handleSelectMerged completes the search box instead of committing a
        // location; their coordinates are NaN precisely so that any code path
        // that ignored the flag would fail loudly instead of booking a ride to
        // a plausible-looking wrong point. (Until 00544 they were filled with
        // the rider's GPS, or the hardcoded Havana centre when there was no
        // fix — which is how a destination silently became an address ~1.5 km
        // away. It reached production; see AddressSearchResult.needsResolution.)
        if (cubanParsed?.partial) {
          const loc = userLocation ?? undefined;
          const mkSuggestion = (addr: string): AddressSearchResult => ({
            address: addr,
            displayName: addr,
            latitude: NaN,
            longitude: NaN,
            needsResolution: true,
          });
          if (cubanParsed.partial === 'waiting_cross1' && cubanParsed.main) {
            const crossStreets = await suggestCrossStreetsSupabase(cubanParsed.main, loc ? { latitude: loc.latitude, longitude: loc.longitude } : undefined);
            if (replaced()) return;
            if (crossStreets.length > 0) {
              setResults(crossStreets.map(cs => mkSuggestion(`${cubanParsed.main} e/ ${cs}`)));
              setFailedSearch(null);
              setIsSearching(false);
              return;
            }
          } else if (cubanParsed.partial === 'waiting_cross2' && cubanParsed.cross1) {
            const crossStreets = await suggestCrossStreetsSupabase(cubanParsed.main, loc ? { latitude: loc.latitude, longitude: loc.longitude } : undefined);
            if (replaced()) return;
            // Filter out the first cross-street already typed
            const filtered = crossStreets.filter(cs => cs.toLowerCase() !== cubanParsed.cross1.toLowerCase());
            if (filtered.length > 0) {
              setResults(filtered.map(cs => mkSuggestion(`${cubanParsed.main} e/ ${cubanParsed.cross1} y ${cs}`)));
              setFailedSearch(null);
              setIsSearching(false);
              return;
            }
          }
        }

        // Complete Cuban address → resolve intersection via Supabase (~5ms)
        if (cubanParsed && !cubanParsed.partial && cubanParsed.cross1) {
          const intersection = await lookupIntersectionPoint(
            cubanParsed.main, cubanParsed.cross1, cubanParsed.cross2,
            userLocation ? { latitude: userLocation.latitude, longitude: userLocation.longitude } : undefined,
          );
          if (replaced()) return;
          if (intersection) {
            setResults([{
              address: intersection.address,
              displayName: intersection.address,
              latitude: intersection.latitude,
              longitude: intersection.longitude,
            }]);
            setFailedSearch(null);
            setIsSearching(false);
            return;
          }
          // If no intersection found, fall through to normal search
        }

        // ── Smart POI search ──
        // search_pois_smart already detects category intent (e.g. "Bar"
        // → bar category; "consultorio del medico" → hospital), mixes
        // name + category matches, and sinks generic-name placeholders.
        // PR F (2026-05-25) — flipped search order: Google PRIMARY, cuba_pois
        // SECONDARY. The user reported on-device 2026-05-25 that the airport
        // bug was caused by a bad cuba_pois result appearing above the
        // correct Google result. Going forward Google goes first; cuba_pois
        // rows that duplicate a Google result (by coord proximity ≤100 m or
        // name token overlap ≥0.7) are silently dropped from the secondary
        // list. PR E's cleanup already removed the worst cuba_pois offenders.
        //
        const normalize = (r: SearchBoxResult): AddressSearchResult => ({
          address: r.address,
          latitude: r.latitude,
          longitude: r.longitude,
          displayName: r.place_name && r.place_name !== r.address ? r.place_name : undefined,
          tricigoCategory: r.tricigoCategory ?? null,
          category: r.category,
          provider: r.source,
          // A neighbourhood/municipality row must not be committed at its
          // centroid — it goes through pin confirmation (see onSelect meta).
          zoneLike: isZoneLevelResult(r) || undefined,
          // TG-105: the provider address was a Plus code; the enrichment pass
          // below builds the Cuban street line from the row's coordinates.
          addressNeedsStreet: r.addressNeedsStreet || undefined,
          received: r.received && {
            address: r.received.address,
            displayName: r.received.place_name && r.received.place_name !== r.received.address ? r.received.place_name : undefined,
          },
        });

        // Fire Google + cuba_pois + streets in parallel. Streets are always
        // fetched now (no longer gated on a detected category) so a real
        // street can't be hidden just because the query looked category-ish;
        // ranking decides the order. Google ~200-400ms via the EF; the local
        // RPCs ~50-100ms.
        // A one-character query is a street-grid query and nothing else. The
        // single-letter/single-digit grids of Vedado, Miramar and dozens of
        // repartos are 11% of every intersection in Cuba, and search_streets
        // (00553) answers them with exact matching. Google is skipped on
        // purpose: it bills a session for a query it cannot resolve, and
        // search_pois_smart would return pure category noise for "C".
        const gridOnly = text.trim().length === 1;

        // Cuban CORNER form ("23 y 12", "Infanta y San Lázaro", "Línea esq. a
        // G"). The server has resolved corners for months; the client never
        // asked because only the block form ("X e/ Y y Z") was parsed, so
        // "23 y 12" reached search_streets and came back as two unrelated
        // streets. Runs IN PARALLEL with the normal search and is only
        // PREPENDED on a hit — a venue literally named "Pan y Canela" keeps
        // its row, and a miss costs one ~5 ms RPC.
        const corner = cubanParsed || categorySearch ? null : parseCornerQuery(text);
        const cornerProximity = userLocation
          ? { latitude: userLocation.latitude, longitude: userLocation.longitude }
          : undefined;

        const outcomes: SearchOutcome[] = [{}, {}, {}];
        const [unifiedAnswered, poisAnswered, streetsAnswered, cornerHit] = await Promise.all([
          gridOnly
            ? Promise.resolve<SearchBoxResult[]>([])
            : searchAddressUnified(text, getSupabaseClient(), userLocation, controller.signal, 10, sessionTokenRef.current ?? undefined, outcomes[0]),
          gridOnly ? Promise.resolve<SearchBoxResult[]>([]) : searchPoisSupabase(text, userLocation, 6, controller.signal, outcomes[1]),
          searchStreetsSupabase(text, userLocation, 8, outcomes[2], controller.signal),
          corner
            ? lookupIntersectionPoint(corner.main, corner.cross1, undefined, cornerProximity).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (replaced()) return;

        // The category is chosen here, before any dedupe (Codex R1 on #1467):
        // Google listed "Banco Metropolitano" with a type we do not know and
        // search_pois_smart listed it as a bank 11 m away. The dedupe kept the
        // Google copy, a filter run after it dropped that copy, and the bank
        // was gone. A copy without the category must not hide a place that a
        // source knows is of it. Streets have no category and go too.
        const unifiedResults = filterCategoryQueryResults(unifiedAnswered, text);
        const poiResults = filterCategoryQueryResults(poisAnswered, text);
        const streetResults = filterCategoryQueryResults(streetsAnswered, text);

        // Drop cuba_pois / street rows that duplicate a higher-tier result
        // (coord ≤100m or name-token overlap ≥0.7), then rank the survivors by
        // proximity bucket (nearest wins) with text/specificity/source as the
        // in-bucket tie-break: a far-province Google hit can no longer sit
        // above a nearby street, while named places keep their edge among
        // equally-close results (the airport-bug guard lives in the score).
        //
        // Coordinate authority is split by row TYPE. dedupeSearchResults keeps
        // whichever list is `primary`, so seniority == coordinate authority:
        //  - VENUES: Google stays senior over cuba_pois (airport bug, PR F).
        //  - STREETS: the local street_intersections row is senior over a
        //    Google street row. Measured over 40 common Havana street names:
        //    Google returns the WRONG street for 19 ("Calle 23"→"Calle 230"
        //    13 km away) and mis-pins most of the rest, while the local row
        //    is a real surveyed corner. A Google street row that duplicates a
        //    local street is dropped; unique ones (streets we don't have)
        //    still surface.
        const googleVenues = unifiedResults.filter((r) => !isProviderStreetResult(r));
        const googleStreets = unifiedResults.filter(isProviderStreetResult);
        const dedupedPois = dedupeSearchResults(googleVenues, poiResults);
        const primaryVenues = [...googleVenues, ...dedupedPois];
        // When the local street DB found the query, Google "street" rows that
        // land far from it are dropped BEFORE dedupe. The name-overlap gate of
        // dedupeSearchResults (>=0.7) misses Google's exact miss ("Calle 23"
        // -> "Calle 230", overlap 0.5) so the wrong coordinate slipped through
        // and could win on `specificity`. Measured against 58 cached Cuban
        // street queries: Google was worse by >2 km in 30 of them, local in 4.
        const localStreetAnchor = streetResults[0]
          ? { latitude: streetResults[0].latitude, longitude: streetResults[0].longitude }
          : null;
        const trustedGoogleStreets = filterProviderStreetsByLocalAnchor(googleStreets, localStreetAnchor);
        const dedupedGoogleStreets = dedupeSearchResults(streetResults, trustedGoogleStreets);
        const primary = [...primaryVenues, ...dedupedGoogleStreets];
        const dedupedStreets = dedupeSearchResults(primary, streetResults);
        const ranked = rankSearchResults([...primary, ...dedupedStreets], text, userLocation, frequentZonesRef.current);

        // Normalize for display. (The client-side Mapbox import that used to
        // ride on Google selections is gone: 00584 learns from the rides
        // themselves, server-side, for the app and the web alike.)
        // National search (no origin in Cuba): our best local row keeps a
        // visible slot even when a mis-pinned provider row outranks it (R6-01).
        // poiResults, not dedupedPois: when a provider row of the same place
        // absorbed our best row, that provider row is the one to keep visible
        // (R6-01, round 7).
        const national = !searchOriginInCuba(userLocation);
        const capped = capSearchResults(ranked, searchResultCap(text), poiResults, national, text);
        // Same for the place written by its whole name, from Cuba (TG-510).
        const named = placeWrittenByName(ranked, poiResults, text);
        const rankedResults: AddressSearchResult[] = capped.map((r) => (r === named ? { ...normalize(r), writtenByName: true } : normalize(r)));
        const keepsLastRows = national || (!!named && capped.indexOf(named) >= capped.length - HISTORY_SLOTS);

        // The resolved corner goes first (displayName === address → it is a
        // street row, so it asks for pin confirmation like any other). Rows
        // that sit on the same corner (≤100 m) are duplicates and go.
        const searchResults: AddressSearchResult[] = cornerHit
          ? [
              {
                address: cornerHit.address,
                displayName: cornerHit.address,
                latitude: cornerHit.latitude,
                longitude: cornerHit.longitude,
                category: 'street',
                provider: 'supabase' as const,
              },
              ...rankedResults.filter((r) =>
                haversineDistance(
                  { latitude: r.latitude, longitude: r.longitude },
                  { latitude: cornerHit.latitude, longitude: cornerHit.longitude },
                ) > 100),
            ].slice(0, searchResultCap(text))
          : rankedResults;

        // Last-resort: nothing came back from anywhere → ultimate Mapbox/
        // Nominatim fallback (free, slower) so the user gets *something*.
        // Not for a category search: that geocoder answers by name and its
        // rows carry no category, so an empty list stays empty (TG-105).
        const fallback: SearchOutcome = {};
        const finalResults: AddressSearchResult[] = searchResults.length > 0 || categorySearch
          ? searchResults
          : await searchAddress(text, 5, userLocation, fallback);
        if (replaced()) return;
        // Nothing to show and a source that never answered is not "there is no
        // such place": below, the results saved from an earlier search. Rows
        // that only came from memory while nobody answered are saved ones too:
        // without a connection a repeated search showed them as if they were new.
        const asked = gridOnly ? [outcomes[2]!] : outcomes;
        const failed = asked.some((o) => o.failed);
        const answeredNow = !!cornerHit
          || asked.some((o) => !o.failed && !o.saved)
          || (searchResults.length === 0 && finalResults.length > 0 && !fallback.saved);
        if (failed && (finalResults.length === 0 || !answeredNow)) {
          kept = finalResults;
          throw new Error('search got no answer');
        }
        setResults(finalResults);
        setHistoryApart(keepsLastRows);
        setFailedSearch(null);
        // Cache successful results
        setCachedResults(text, searchResults, userLocation).catch(() => {});

        // Background cross-street enrichment (only for generic streets, not POIs).
        // LABEL ONLY — the row keeps its own coordinates. enrichWithCrossStreets
        // used to hand back a re-resolved point that callers wrote over the row
        // the user was about to tap; that point came from a fuzzy 5 km lookup
        // and could land on an unrelated street. See its doc comment.
        const toEnrich = searchResults.filter(r => r.latitude && r.longitude);
        Promise.allSettled(
          toEnrich.map(async (r) => {
            if (!shouldEnrichResult(r)) return null;
            const enriched = await enrichWithCrossStreets(r.latitude, r.longitude);
            if (enriched && !replaced()) {
              const hasBlock = enriched.address.includes(' e/ ') || enriched.address.includes(' entre ');
              // A row that lost a Plus code takes any Cuban street line, a
              // corner ("X y Y") included: anything beats the bare town name.
              if (r.addressNeedsStreet || hasBlock) {
                // Match back by identity, not array position: `results` can be
                // replaced while these promises are in flight, and an index
                // would then land the enrichment on a different row.
                // The text too: two rows can share one point.
                return {
                  lat: r.latitude,
                  lng: r.longitude,
                  from: r.address,
                  address: completeAddress(r.address, enriched),
                  // The text this row had here before TG-105: the block alone.
                  received: hasBlock && shouldEnrichResult(r.received ?? r) ? { address: enriched.address, displayName: enriched.address } : r.received,
                };
              }
            }
            return null;
          })
        ).then((settled) => {
          if (replaced()) return;
          setResults(prev => {
            let changed = false;
            const updated = prev.map((row) => {
              for (const s of settled) {
                if (s.status === 'fulfilled' && s.value
                    && s.value.lat === row.latitude && s.value.lng === row.longitude
                    && s.value.from === row.address) {
                  changed = true;
                  // A named venue keeps its name; a street row is named by its
                  // address, now with its corner.
                  const named = !!row.displayName && row.displayName !== row.address;
                  return { ...row, address: s.value.address, displayName: named ? row.displayName : s.value.address, addressNeedsStreet: undefined, received: s.value.received };
                }
              }
              return row;
            });
            return changed ? updated : prev;
          });
        });
      } catch {
        if (replaced()) return;
        // Rows an older version cached for a category word were not chosen
        // by category (TG-105).
        const saved = await getCachedResults(text).catch(() => null);
        const cached = filterCategoryQueryResults(saved?.results ?? [], text);
        if (replaced()) return;
        // Nothing saved for "hoteles", and the list still has what was saved
        // for "hotel": those rows answer both, so they and the notice stay.
        if (cached.length === 0 && kept.length === 0 && sameCategory(failedSearch?.text, text)) return;
        // An older version did not save who found a row. Until those expire (7 days) they count as
        // Google's, which must be named wherever a place of theirs is shown.
        const shown = cached.length > 0 ? cached.map((r) => (r.provider ? r : { ...r, provider: 'google' as const })) : kept;
        setResults(shown);
        // The saved row says whether it is the place written by its whole name, which a provider can name
        // otherwise. In what an older version saved, it is told by its name.
        const names = shown.map((r) => ({ place_name: r.displayName, latitude: r.latitude, longitude: r.longitude }));
        const marked = shown.findIndex((r) => r.writtenByName);
        const byName = placeWrittenByName(names, names, text);
        const namedAt = marked >= 0 || !byName ? marked : names.indexOf(byName);
        setHistoryApart(!searchOriginInCuba(userLocation) || (namedAt >= 0 && namedAt >= shown.length - HISTORY_SLOTS));
        setFailedSearch(cached.length > 0
          ? { text, askedFrom: saved?.origin ?? null, kept, keptFrom: userLocation }
          : { text, askedFrom: userLocation, kept: [], keptFrom: null });
      } finally {
        // Only the search for the query still in the box may settle the UI.
        // A slower, older search finishing here used to clear the spinner
        // while the newer one was still in flight — the empty-state flash.
        if (!replaced()) {
          hasSearchedRef.current = true;
          setIsSearching(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);
  }, [userLocation, failedSearch]);

  // Searched once, and once more if a position arrives while they are still what the box says: near places go first.
  // `handleTextChange` is also a new one after each failure: without the position, a server that does not answer was
  // asked again and again on its own.
  const broughtRef = useRef(initialQuery);
  const broughtNearRef = useRef<{ position: GeoPoint | null } | null>(null);
  useEffect(() => {
    const words = broughtRef.current;
    if (!words) return;
    const before = broughtNearRef.current;
    if (before && lastQueryRef.current !== words) broughtRef.current = undefined;
    if (before && (!broughtRef.current || isSamePosition(before.position, userLocation))) return;
    broughtNearRef.current = { position: userLocation };
    handleTextChange(words);
  }, [handleTextChange, userLocation]);

  // A search that got no answer runs again when the connection comes back.
  const online = useOnlineStatus();
  const retryFailedSearch = useRef(() => {});
  retryFailedSearch.current = () => {
    if (searchFailed && query.trim()) handleTextChange(query);
  };
  useEffect(() => {
    if (online) retryFailedSearch.current();
  }, [online]);

  // Cleanup timeout on unmount
  useEffect(() => {
    // Capture the ref objects (not their .current) so the cleanup mutates the
    // live values without tripping the ref-in-cleanup lint rule.
    const selectGen = selectGenRef;
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
      // Invalidate any in-flight background label upgrade so it can't call
      // onSelect after this input is gone — that late write is what used to
      // revert a pin the rider had just corrected on the map.
      selectGen.current++;
    };
  }, []);

  const handleSelectResult = (result: AddressSearchResult) => {
    triggerSelection();
    trackEvent('address_searched', { query: query.trim() });
    setQuery('');
    setResults([]);
    setIsExpanded(false);
    // Session ends on selection — drop the Google Places session token so
    // the next search starts a fresh billable session.
    sessionTokenRef.current = null;
    // 00537: same rule as handleSelectMerged — any street-address result
    // (no distinct POI name) confirms the pin; see onSelect meta.confirmPin.
    const zoneLike = !!result.zoneLike;
    onSelect(
      result.address,
      { latitude: result.latitude, longitude: result.longitude },
      { confirmPin: !result.displayName || result.displayName === result.address || zoneLike, zoneLike },
    );
  };

  const handleSelectSaved = (loc: SavedLocation) => {
    triggerSelection();
    setQuery('');
    setResults([]);
    setIsExpanded(false);
    sessionTokenRef.current = null;
    onSelect(loc.address, { latitude: loc.latitude, longitude: loc.longitude });
  };

  const handleSelectRecent = (loc: RecentAddress) => {
    triggerSelection();
    setQuery('');
    setResults([]);
    setIsExpanded(false);
    sessionTokenRef.current = null;
    onSelect(loc.address, { latitude: loc.latitude, longitude: loc.longitude });
  };

  const tokens = useTokens();
  // Four categories to a row; two with large text, or their names were cut
  // («Hospit…», «Farmac…», P35).
  const categoryWidth = isLargeText(useWindowDimensions().fontScale) ? '50%' : '25%';

  // Presets worth offering are the ones the rider can actually ride to.
  // ALL_PRESETS mixes Havana landmarks with province-capital centers; keep
  // the closest few within 60 km and hide the section entirely elsewhere.
  const nearbyPresets = useMemo(() => {
    if (!near || !Number.isFinite(near.latitude) || !Number.isFinite(near.longitude)) return [];
    return ALL_PRESETS
      .map((p) => ({ p, d: haversineDistance(near, { latitude: p.latitude, longitude: p.longitude }) }))
      .filter((x) => x.d < 60_000)
      .sort((a, b) => a.d - b.d)
      .slice(0, 8)
      .map((x) => x.p);
  }, [near]);

  // Casa / Trabajo slots + the rest of the saved places (00578).
  const fixedPlaces = useMemo(() => resolveFixedPlaces(savedLocations), [savedLocations]);

  /** The search under way, if any, is over: the rider picked a place or cleared the box. */
  const endSearch = () => {
    broughtRef.current = undefined;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    abortRef.current?.abort();
    lastQueryRef.current = '';
    hasSearchedRef.current = false;
    sessionTokenRef.current = null;
    selectGenRef.current++;
    setQuery('');
    setResults([]);
    setIsSearching(false);
    setFailedSearch(null);
    setIsLocating(false);
  };

  /** Ends the search and closes the panel for a picked place. False for a second tap on the same panel. */
  const pick = (): boolean => {
    if (pickedRef.current) return false;
    pickedRef.current = true;
    endSearch();
    setIsExpanded(false);
    return true;
  };

  const handleSelectPreset = (preset: typeof HAVANA_PRESETS[number]) => {
    if (!pick()) return;
    triggerSelection();
    // TG-87: with its name, not only its street.
    onSelect(presetAddress(preset), { latitude: preset.latitude, longitude: preset.longitude });
  };

  const handleUseMyLocation = async () => {
    if (isLocating) return;
    setIsLocating(true);
    setGeocodeError(null);
    const gen = selectGenRef.current;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (gen !== selectGenRef.current) return;
      if (status !== 'granted') {
        setGeocodeError(t('home.geocode_error', { defaultValue: 'No se pudo obtener la dirección. Intenta escribirla manualmente.' }));
        return;
      }
      const pos = await newFix({
        accuracy: Location.Accuracy.Balanced,
      });
      const address = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      // The fix can take many seconds. Meanwhile the rider may have picked
      // another place, typed one or closed the search: that choice stays.
      if (gen !== selectGenRef.current || !pick()) return;
      // Incident cd09ba9f: when reverse geocode finds nothing (data gap or
      // timeout), raw coordinates reached the driver's offer card. Fall back
      // to the nearest local preset ("Cerca de Vedado" — no network) first;
      // both fallback forms are sentinels the server backstop (00539)
      // upgrades with real intersection data at ride creation.
      const gpsPoint = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      const nearPreset = address ? null : findNearestPreset(gpsPoint, 5000);
      onSelect(
        address
          ?? (nearPreset ? `Cerca de ${nearPreset.label}` : `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`),
        gpsPoint,
        { fromGps: true },
      );
    } catch {
      if (gen === selectGenRef.current) setGeocodeError(t('home.geocode_error', { defaultValue: 'No se pudo obtener la dirección. Intenta escribirla manualmente.' }));
    } finally {
      // Not when another tap is already locating.
      if (gen === selectGenRef.current) setIsLocating(false);
    }
  };

  const handleFocus = () => {
    pickedRef.current = false;
    setIsExpanded(true);
    setGeocodeError(null);
  };

  // ── Local filtering (instant results while API is loading) ──
  const queryLower = query.trim().toLowerCase();
  const hasActiveQuery = queryLower.length >= 2;
  // GPS can replace a stored origin after the failed search settles. Recheck
  // both sources at render time so the notice and the list agree without a retry.
  // The words in the box count as much as the ones that failed: these rows stay
  // in the list while the search for the new words is under way.
  const results = useMemo(() => {
    if (!failedSearch) return receivedResults;
    const failedCategory = categoryQueryCategories(failedSearch.text) !== null;
    if (!failedCategory && !categoryQueryCategories(query)) return receivedResults;
    const received = filterCategoryQueryResults(receivedResults, query);
    if (!userLocation) return received;
    // A far place found by its name says nothing about what is near.
    const origin = (point: GeoPoint | null) => (failedCategory ? point : null);
    const nearby = nearbySavedPlaces(received, userLocation, origin(failedSearch.askedFrom));
    return nearby.length
      ? nearby
      : nearbySavedPlaces(filterCategoryQueryResults(failedSearch.kept, query), userLocation, origin(failedSearch.keptFrom));
  }, [failedSearch, query, receivedResults, userLocation]);

  const handleSelectPrediction = (pred: PredictedDestination) => {
    triggerSelection();
    setQuery('');
    setResults([]);
    setIsExpanded(false);
    sessionTokenRef.current = null;
    onSelect(pred.address, { latitude: pred.latitude, longitude: pred.longitude });
  };

  // UBER-1.3: Unified select handler for merged results.
  // Callers pass extra metadata (priority, source, icon, distanceKm)
  // used for UI badging upstream; the handler itself only needs the
  // coordinates, so accept the enrichment fields as optional so both
  // shapes type-check without an unsafe cast at each call site.
  /**
   * Commit a row with real coordinates: collapse the input, tell the parent,
   * then upgrade the label in the background. Shared by the merged-list tap
   * and the one-tap cross-street resolution below.
   */
  const commitSelection = (item: {
    address: string;
    displayName?: string;
    latitude: number;
    longitude: number;
    streetLike?: boolean;
    zoneLike?: boolean;
    /** Details saved with the place (home/work/recents) — prefill the ride's notes. */
    notes?: string | null;
  }) => {
    if (!pick()) return;
    trackEvent('address_searched', { query: query.trim() });
    // Immediate select: "POI name, street" for a POI with a known address, so
    // the user sees the full label right away.
    const initial = pickedLabel(item);
    // 00537 (incident b428022b): every street-address search result asks for
    // pin confirmation — geocoders mis-pin Cuban addresses and the local
    // street DB is OSM-derived (see matchedApi mapping). Named POIs and
    // saved/recent/prediction rows (streetLike undefined) skip: those coords
    // were searched by name or already ridden to. A ZONE row (neighbourhood /
    // municipality) always confirms: its coordinate is a centroid, not a door.
    const zoneLike = !!item.zoneLike;
    const confirmPin = !!item.streetLike || zoneLike;
    // Generation guard for the background label upgrade below: a slow
    // reverseGeocode can't land after the user already moved on.
    const selectGen = selectGenRef.current;
    onSelect(initial, { latitude: item.latitude, longitude: item.longitude }, { confirmPin, zoneLike, notes: item.notes ?? undefined });
    // Background: the street line of the point adds its corner to what the
    // rider picked, and the municipality if it is missing (TG-105). It never
    // replaces a word of it: see completeAddress.
    if (item.latitude && item.longitude) {
      reverseGeocodeStructured(item.latitude, item.longitude).then((line) => {
        // 00544: this second onSelect carries NO meta, so it used to overwrite
        // whatever the pin-confirmation screen had just written — reverting a
        // pin the rider had corrected by hand back to the original search
        // coordinates. Drop it if anything happened since.
        if (selectGen !== selectGenRef.current) return;
        const completed = pickedLabel(item, line);
        if (completed !== initial) onSelect(completed, { latitude: item.latitude, longitude: item.longitude });
      }).catch(() => {});
    }
  };

  const handleSelectMerged = (item: {
    address: string;
    displayName?: string;
    latitude: number;
    longitude: number;
    priority?: number;
    source?: string;
    icon?: string;
    distanceKm?: number | null;
    streetLike?: boolean;
    zoneLike?: boolean;
    needsResolution?: boolean;
    notes?: string | null;
  }) => {
    triggerSelection();

    // A cross-street suggestion is a TEXT COMPLETION with no geometry. Never
    // commit these — their lat/lng are NaN by design.
    if (item.needsResolution || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) {
      // One tap: a COMPLETE "X e/ Y y Z" completion is resolved right here
      // instead of being fed back into the box for the rider to tap the
      // same address a second time. The partial ones ("X e/ Y") still
      // complete the text so the next cross street can be suggested.
      const parsed = parseCubanAddress(item.address);
      if (parsed && !parsed.partial && parsed.cross1) {
        setQuery(item.address);
        lastQueryRef.current = item.address;
        setIsSearching(true);
        const loc = userLocation
          ? { latitude: userLocation.latitude, longitude: userLocation.longitude }
          : undefined;
        lookupIntersectionPoint(parsed.main, parsed.cross1, parsed.cross2, loc)
          .then((hit) => {
            if (lastQueryRef.current !== item.address) return;
            if (hit) {
              setIsSearching(false);
              commitSelection({
                address: hit.address,
                displayName: hit.address,
                latitude: hit.latitude,
                longitude: hit.longitude,
                streetLike: true,
              });
            } else {
              handleTextChange(item.address);
            }
          })
          .catch(() => {
            if (lastQueryRef.current === item.address) handleTextChange(item.address);
          });
        return;
      }
      handleTextChange(item.address);
      return;
    }

    // A row that names ONLY a street is an unfinished Cuban address: 78 % of
    // real destinations are a corner. Committing it drops the rider somewhere
    // along a street that can run for kilometres (they then have to hunt for
    // the right block by dragging the pin). Ask the question the address is
    // missing instead, reusing the same completions the "23 e/" typing path
    // already produces.
    //
    // Only street rows (`source === 'api'`): a POI named "Infanta" is an
    // answer, not half of one. And if the street has no known cross streets,
    // fall through to the previous behaviour rather than stranding the rider
    // on an empty list.
    const bareStreet = item.source === 'api' ? bareStreetName(item.address) : null;
    if (bareStreet) {
      const completion = `${bareStreet} e/ `;
      setQuery(completion);
      lastQueryRef.current = completion;
      setIsSearching(true);
      const loc = userLocation
        ? { latitude: userLocation.latitude, longitude: userLocation.longitude }
        : undefined;
      suggestCrossStreetsSupabase(bareStreet, loc)
        .then((crossStreets) => {
          if (lastQueryRef.current !== completion) return;
          setIsSearching(false);
          if (crossStreets.length === 0) {
            commitSelection(item);
            return;
          }
          // Same contract as the typing path: NO geometry, needsResolution
          // set, coordinates NaN so any caller that ignored the flag fails
          // loudly instead of booking a plausible-looking wrong point.
          setResults(crossStreets.map((cs) => ({
            address: `${bareStreet} e/ ${cs}`,
            displayName: `${bareStreet} e/ ${cs}`,
            latitude: NaN,
            longitude: NaN,
            needsResolution: true,
          })));
        })
        .catch(() => {
          if (lastQueryRef.current !== completion) return;
          setIsSearching(false);
          commitSelection(item);
        });
      return;
    }

    // TG-105: a recent, saved or predicted place may carry text written before
    // addresses were cleaned (a Plus code, a coordinate). Commit the cleaned form.
    if (item.source === 'saved' || item.source === 'recent' || item.source === 'prediction') {
      commitSelection({ ...item, address: usableStoredAddress(item.address, item) });
      return;
    }
    commitSelection(item);
  };

  // UBER-1.3: Merge and rank all sources into a single list of up to 5.
  // displayName carries the POI name when distinct from address so the
  // dropdown can render two-line "POI / address" rows.
  type MergedResult = {
    address: string;
    displayName?: string;
    latitude: number;
    longitude: number;
    priority: number;
    source: string;
    distanceKm: number | null;
    icon: string;
    /**
     * Category emoji rendered to the left of the row. Set for POI rows
     * coming from `search_pois_smart` so the dropdown shows 🏥 / 🍺 / ⛽
     * / etc. at a glance. Streets and Mapbox-fallback rows leave this
     * undefined and fall back to the Ionicon `icon` field.
     */
    emoji?: string;
    /** See AddressSearchResult.zoneLike — forces pin confirmation. */
    zoneLike?: boolean;
    provider?: AddressSearchResult['provider'];
  };

  const mergedResults: MergedResult[] = (() => {
    if (!hasActiveQuery) return [];

    // TG-105 (Codex R2 on #1467): a category search ("banco", the "Bancos"
    // quick search) lists no history. A history row carries no category, so
    // it can only match by its name, and "Bancos" listed a blood bank from
    // the history above the banks. The places of the category come from the
    // search; a bank of the history that the search found is listed there.
    // Any other query ("banco de sangre") reaches the history as before.
    const categorySearch = categoryQueryCategories(queryLower) !== null;
    const inHistory = (target: string | undefined) => !categorySearch && !!target && historyMatchesQuery(queryLower, target);

    // historyMatchesQuery, not fuzzyMatch: these rows sort ABOVE every search
    // result and then the list gets cut short, so a loose match here evicts
    // the row the rider is looking for. fuzzyMatch's fast path is
    // `address.includes(query)` over the FULL address, and nearly every Cuban
    // address contains "Calle" — measured, "cal" matched 4 of 5 realistic
    // recents and took 4 of the 5 visible slots.
    const matchedPreds = predictions
      .filter((p) => inHistory(p.address))
      .map((p) => ({ address: p.address, latitude: p.latitude, longitude: p.longitude, priority: 1, source: 'prediction', icon: 'navigate-outline' as const }));

    const matchedSvd = savedLocations
      .filter((s) => inHistory(s.address) || inHistory(s.label))
      .map((s) => ({ address: s.address, latitude: s.latitude, longitude: s.longitude, priority: 2, source: 'saved', icon: 'star' as const }));

    const matchedRec = recentAddresses
      .filter((r) => inHistory(r.address))
      .map((r) => ({ address: r.address, latitude: r.latitude, longitude: r.longitude, priority: 3, source: 'recent', icon: 'time-outline' as const }));

    // The search already chose its rows by category; `results` can still hold
    // the rows of an earlier query or of the offline cache while this one runs.
    const matchedApi = filterCategoryQueryResults(results, queryLower)
      .map((r) => ({
        address: r.address,
        displayName: r.displayName,                             // ← POI name passes through
        latitude: r.latitude,
        longitude: r.longitude,
        priority: 4,
        source: r.displayName ? 'poi' : 'api',                  // ← POI vs street
        icon: r.displayName ? ('business-outline' as const) : ('location-outline' as const),
        emoji: searchResultEmoji({ tricigoCategory: r.tricigoCategory, category: r.category, place_name: r.displayName ?? r.address, address: r.address }),
        // 00537: street-address results confirm the pin regardless of source.
        // External geocoders mis-pin Cuban street addresses (incident
        // b428022b: 1,650 m off), and the local street_intersections data is
        // OSM-derived — not trusted enough to skip confirmation either
        // (product decision 2026-08-01). displayName === address covers rows
        // whose label was overwritten by the cross-street enrichment (which
        // also swaps in street_intersections coords). Named POIs keep
        // skipping: they're searched by name and pin reliably.
        streetLike: !r.displayName || r.displayName === r.address,
        // Cross-street text completions carry no geometry — see
        // handleSelectMerged, which completes the query instead of selecting.
        needsResolution: r.needsResolution,
        zoneLike: r.zoneLike,
        received: r.received,
        provider: r.provider,
      }));

    const all = [...matchedPreds, ...matchedSvd, ...matchedRec, ...matchedApi];

    // Dedupe, history slots and length (see searchRowSelection): a place that
    // is both a history row and a visible search result shows once, as the
    // search result (QA R7-02).
    const visible = selectSearchRows(all, visibleRowCap(all, queryLower, historyApart));

    // A text completion has no point yet. haversineDistance returns zero
    // for invalid inputs, which would look like a place at the rider's feet.
    return visible.map((item) => {
      const point = 'needsResolution' in item && item.needsResolution
        ? null
        : usablePosition(item.latitude, item.longitude);
      return {
        ...item,
        distanceKm: userLocation && point ? haversineDistance(userLocation, point) / 1000 : null,
      };
    });
  })();

  // Google and Mapbox ask for their name while a row of theirs is in the list, saved ones included.
  const attribution = inferAttributionSource(mergedResults.map((r) => ({ source: r.provider ?? '' })));

  // With no results, a well-known place the words are close to. Words that are
  // already its name are not a mistake to ask about ("capitolio" for Capitolio):
  // that one is offered as the place it is.
  const knownPlace = useMemo(() => {
    if (!hasActiveQuery || mergedResults.length > 0 || isSearching) return null;
    const q = query.trim();
    if (q.length < 3) return null;
    const plain = (text: string) => stripAccents(text).toLowerCase().trim().replace(/\s+/g, ' ');
    const named = HAVANA_PRESETS.find((preset) => plain(preset.label) === plain(q));
    if (named) return { preset: named, sameName: true };
    const close = HAVANA_PRESETS.find((preset) => fuzzyMatch(q, preset.label, 0.4) || fuzzyMatch(q, preset.address, 0.4));
    return close ? { preset: close, sameName: false } : null;
  }, [hasActiveQuery, mergedResults.length, isSearching, query]);

  const rowKeys = searchRowKeys(mergedResults);

  // `py-1` is 7 points.
  const field = oneLineText(7);

  // If address is selected and not searching, show compact view
  if (selectedAddress && !isExpanded) {
    return (
      <Pressable
        className="bg-neutral-100 dark:bg-cuban-dark-elev2 rounded-xl px-4 py-3 mb-2 flex-row items-center"
        onPress={() => { pickedRef.current = false; setIsExpanded(true); }}
        accessibilityRole="button"
      >
        <Ionicons name="location-outline" size={18} color={colors.brand.orange} />
        <Text variant="body" color="primary" className="flex-1 ml-2" numberOfLines={1}>
          {shownAddress(selectedAddress)}
        </Text>
        <Ionicons name="pencil-outline" size={16} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
      </Pressable>
    );
  }

  return (
    <View className="mb-2">
      {/* Search input */}
      <View className="bg-neutral-100 dark:bg-cuban-dark-elev2 rounded-xl px-3 py-2 flex-row items-center" accessibilityRole="search">
        <Ionicons name="search-outline" size={18} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
        <TextInput
          ref={inputRef}
          className={`flex-1 ${field.className} text-neutral-900 dark:text-neutral-100 ml-2 py-1`}
          style={field.style}
          placeholder={placeholder ?? t('ride.search_address', { defaultValue: 'Buscar dirección...' })}
          // TG-100 B3: on the field's dark:bg-neutral-800 (#262626) darkColors.text.tertiary was 4.38:1;
          // subtleText.dark is 5.25:1. Light stays #666666 on neutral-100 (5.0:1).
          placeholderTextColor={isDark ? subtleText.dark : colors.text.tertiary}
          value={query}
          onChangeText={handleTextChange}
          onFocus={handleFocus}
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel={placeholder ?? t('ride.search_address', { defaultValue: 'Buscar dirección...' })}
        />
        {isSearching && <ActivityIndicator size="small" color={colors.brand.orange} />}
        {query.length > 0 && !isSearching && (
          <Pressable
            onPress={endSearch}
            hitSlop={13}
            accessibilityRole="button"
            accessibilityLabel={t('ride.clear_search_a11y', { defaultValue: 'Borrar búsqueda' })}
          >
            <Ionicons name="close-circle" size={18} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
          </Pressable>
        )}
      </View>

      {/* No answer: what we show instead, and how to ask again. */}
      {searchFailed && isExpanded && hasActiveQuery && (
        <View className="mt-2">
          <ConnectionNotice
            text={results.length > 0
              ? t('home.offline_results', { defaultValue: 'No pudimos buscar. Mostramos resultados guardados.' })
              : t('home.search_failed', { defaultValue: 'No pudimos buscar. Revisa tu conexión.' })}
            action={{ label: t('common:retry', { defaultValue: 'Reintentar' }), onPress: () => handleTextChange(query) }}
          />
        </View>
      )}

      {/* Geocoding error inline */}
      {geocodeError && (
        <View className="px-3 py-2 mt-1">
          <Text variant="caption" color="error">
            {geocodeError}
          </Text>
        </View>
      )}

      {/* Merged ranked results (query >= 2 chars) — max 5 */}
      {isExpanded && hasActiveQuery && (mergedResults.length > 0 || isSearching || !searchFailed || !!knownPlace || !!onPickOnMap) && (
        <View className="bg-white dark:bg-cuban-dark-elev1 rounded-xl mt-1 border border-neutral-200 dark:border-cuban-dark-border overflow-hidden">
          {/* On an iPhone a slide that starts on a result moves this list, not the one of the screen. */}
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" nestedScrollEnabled>
            {mergedResults.map((item, index) => (
              <Pressable
                key={rowKeys[index]}
                className={`px-4 flex-row items-center border-b border-neutral-100 dark:border-cuban-dark-border ${index === 0 ? 'py-4' : 'py-3'}`}
                onPress={() => handleSelectMerged(item)}
                accessibilityRole="button"
                accessibilityLabel={searchResultA11yLabel(shownName(item.displayName) || undefined, shownAddress(item.address))}
              >
                {item.emoji ? (
                  // An icon: with large text it grew out of its column, over the name.
                  <Text allowFontScaling={false} style={{ fontSize: index === 0 ? 20 : 18, width: 22, textAlign: 'center' }}>
                    {item.emoji}
                  </Text>
                ) : (
                  <Ionicons
                    name={item.icon as any}
                    size={index === 0 ? 18 : 16}
                    color={index === 0 ? colors.brand.orange : (isDark ? darkColors.text.secondary : colors.neutral[500])}
                  />
                )}
                <View className="flex-1 ml-2">
                  {/* Two-line layout when this is a POI with a separate
                      street address. Single-line when result is a plain
                      street/intersection (displayName === undefined). */}
                  {item.displayName ? (
                    <>
                      <Text
                        variant={index === 0 ? 'body' : 'bodySmall'}
                        className="font-semibold"
                        numberOfLines={2}
                      >
                        {shownName(item.displayName)}
                      </Text>
                      {item.address && item.address !== item.displayName && (
                        <Text variant="caption" color="tertiary" numberOfLines={2} className="mt-0.5">
                          {shownAddress(item.address)}
                        </Text>
                      )}
                      {item.zoneLike && (
                        <View className="flex-row items-center mt-0.5">
                          <Ionicons name="alert-circle-outline" size={12} color={colors.brand.orange} />
                          <Text variant="caption" style={{ color: isDark ? colors.brand.orange : colors.link.onLight, marginLeft: 4, flex: 1 }}>
                            {t('ride.zone_caption', { defaultValue: 'Zona amplia: te pediremos ajustar el pin' })}
                          </Text>
                        </View>
                      )}
                    </>
                  ) : (
                    <Text
                      variant={index === 0 ? 'body' : 'bodySmall'}
                      className={index === 0 ? 'font-semibold' : ''}
                      numberOfLines={2}
                    >
                      {shownAddress(item.address)}
                    </Text>
                  )}
                </View>
                {item.distanceKm != null && Number.isFinite(item.distanceKm) && item.distanceKm < 500 && (
                  <Text variant="caption" color="tertiary" className="ml-2">
                    {item.distanceKm < 1
                      ? `${Math.round(item.distanceKm * 1000)} m`
                      : `${item.distanceKm.toFixed(1)} km`}
                  </Text>
                )}
              </Pressable>
            ))}

            {/* PR 4 of POI parity — TOS attribution for external search providers */}
            {attribution && (
              <SourceAttribution source={attribution} isDark={isDark} />
            )}

            {/* Skeleton loading while API is searching and no local results */}
            {isSearching && mergedResults.length === 0 && (
              <SkeletonRows />
            )}

            {/* Searching indicator when local results exist but API still loading */}
            {isSearching && mergedResults.length > 0 && (
              <View className="px-4 py-2 flex-row items-center justify-center">
                <ActivityIndicator size="small" color={colors.neutral[300]} />
                <Text variant="caption" color="tertiary" className="ml-2">
                  {t('home.searching_more', { defaultValue: 'Buscando más resultados...' })}
                </Text>
              </View>
            )}

            {/* Nothing to list — only once a search for THIS query has settled.
                Without an answer the notice above says so, not "no results". */}
            {!isSearching && hasSearchedRef.current && mergedResults.length === 0 && (
              <View className="px-4 py-3">
                {!searchFailed && (
                  <>
                    <Text variant="caption" color="secondary">
                      {t('home.no_address_results', { defaultValue: 'No se encontraron resultados' })}
                    </Text>
                    <Text variant="caption" color="tertiary" className="mt-1">
                      {t('home.try_another_address', { defaultValue: 'Intenta con otra dirección' })}
                    </Text>
                  </>
                )}
                {knownPlace?.sameName && (
                  <Pressable
                    className="flex-row items-center mt-2 py-2"
                    style={{ minHeight: 44 }}
                    accessibilityRole="button"
                    accessibilityLabel={searchResultA11yLabel(knownPlace.preset.label, shownAddress(knownPlace.preset.address))}
                    onPress={() => handleSelectPreset(knownPlace.preset)}
                  >
                    <Ionicons name="location-outline" size={16} color={isDark ? darkColors.text.secondary : colors.neutral[500]} />
                    <View className="flex-1 ml-2">
                      <Text variant="body" className="font-semibold">{knownPlace.preset.label}</Text>
                      <Text variant="caption" color="secondary">{shownAddress(knownPlace.preset.address)}</Text>
                    </View>
                  </Pressable>
                )}
                {knownPlace && !knownPlace.sameName && (
                  <Pressable
                    className="flex-row items-center mt-2 py-2"
                    style={{ minHeight: 44 }}
                    accessibilityRole="button"
                    onPress={() => handleSelectPreset(knownPlace.preset)}
                  >
                    <Ionicons name="help-circle-outline" size={16} color={colors.brand.orange} />
                    <Text variant="bodySmall" color="accent" className="ml-2">
                      {t('home.did_you_mean', { defaultValue: '¿Quisiste decir' })}{' '}
                      <Text variant="bodySmall" className="font-semibold">{knownPlace.preset.label}</Text>?
                    </Text>
                  </Pressable>
                )}
                {onPickOnMap && (
                  <Pressable
                    className="flex-row items-center mt-3 py-2"
                    style={{ minHeight: 44 }}
                    accessibilityRole="button"
                    onPress={() => { setIsExpanded(false); onPickOnMap(); }}
                  >
                    <Ionicons name="map-outline" size={16} color={colors.brand.orange} />
                    <Text variant="bodySmall" style={{ color: isDark ? colors.brand.orange : colors.link.onLight }} className="ml-2 font-medium">
                      {t('ride.pick_on_map', { defaultValue: 'Elegir en el mapa' })}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      )}

      {/* UBER-1.3: Suggestions panel (no active query) — merged ranked list */}
      {isExpanded && !hasActiveQuery && (
        <View className="mt-2">
          {/* Pick on map */}
          {onPickOnMap && (
            <Pressable
              className="flex-row items-center px-3 py-3 mb-1 rounded-lg bg-neutral-50 dark:bg-cuban-dark-elev2"
              onPress={() => { setIsExpanded(false); onPickOnMap(); }}
              accessibilityRole="button"
            >
              <Ionicons name="map-outline" size={18} color={colors.brand.orange} />
              <Text variant="body" style={{ color: isDark ? colors.brand.orange : colors.link.onLight }} className="flex-1 ml-3">
                {t('ride.pick_on_map', { defaultValue: 'Elegir en el mapa' })}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={isDark ? darkColors.text.secondary : colors.neutral[400]} />
            </Pressable>
          )}

          {/* Use my location */}
          {showUseMyLocation && (
            <Pressable
              className="flex-row items-center px-3 py-3 mb-1 rounded-lg bg-neutral-50 dark:bg-cuban-dark-elev2"
              onPress={handleUseMyLocation}
              disabled={isLocating}
              accessibilityRole="button"
              accessibilityLabel={isLocating
                ? t('ride.locating', { defaultValue: 'Obteniendo ubicación...' })
                : t('ride.use_my_location', { defaultValue: 'Usar mi ubicación' })}
              accessibilityState={{ busy: isLocating, disabled: isLocating }}
            >
              <Ionicons
                name="navigate"
                size={18}
                color={colors.brand.orange}
              />
              <Text variant="body" color="accent" className="flex-1 ml-3">
                {isLocating
                  ? t('ride.locating', { defaultValue: 'Obteniendo ubicación...' })
                  : t('ride.use_my_location', { defaultValue: 'Usar mi ubicación' })}
              </Text>
              {isLocating && <ActivityIndicator size="small" color={colors.brand.orange} />}
            </Pressable>
          )}

          {/* Casa / Trabajo — fixed slots, always offered. An empty slot is
              an invitation to save it; a filled one carries its details
              ("#302 apto 4") straight into the ride's notes. */}
          {showFixedPlaces && (
            <View className="mb-2">
              {(['home', 'work'] as const).map((slot) => {
                const place = fixedPlaces[slot];
                const iconName = slot === 'home' ? 'home' : 'briefcase';
                if (place) {
                  return (
                    <Pressable
                      key={`fixed-${slot}`}
                      className="flex-row items-center px-3 py-3 rounded-lg"
                      onPress={() => handleSelectMerged({ address: place.address, latitude: place.latitude, longitude: place.longitude, priority: 0, source: 'saved', icon: iconName, distanceKm: null, notes: place.details ?? null })}
                      accessibilityRole="button"
                    >
                      <Ionicons name={iconName} size={18} color={colors.brand.orange} />
                      <View className="flex-1 ml-3">
                        <Text variant="body" className="font-semibold" numberOfLines={1}>{savedPlaceLabel(place, placeNames)}</Text>
                        <Text variant="caption" color="tertiary" numberOfLines={1}>{shownAddress(place.address)}</Text>
                      </View>
                    </Pressable>
                  );
                }
                return (
                  <Pressable
                    key={`fixed-${slot}`}
                    className="flex-row items-center px-3 py-3 rounded-lg"
                    onPress={() => { setIsExpanded(false); router.push(`/profile/saved-locations?kind=${slot}`); }}
                    accessibilityRole="button"
                  >
                    <Ionicons name={slot === 'home' ? 'home-outline' : 'briefcase-outline'} size={18} color={isDark ? darkColors.text.secondary : colors.neutral[500]} />
                    <Text variant="body" color="secondary" className="flex-1 ml-3" numberOfLines={1}>
                      {slot === 'home'
                        ? t('ride.add_home', { defaultValue: 'Agregar Casa' })
                        : t('ride.add_work', { defaultValue: 'Agregar Trabajo' })}
                    </Text>
                    <Ionicons name="add-circle-outline" size={18} color={colors.brand.orange} />
                  </Pressable>
                );
              })}
            </View>
          )}

          {/* Other saved places (everything that is not the Casa / Trabajo slot) */}
          {fixedPlaces.others.length > 0 && (
            <View className="mb-2">
              <Text variant="caption" color="tertiary" className="px-1 mb-1" style={{ fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 11 }}>
                {t('ride.saved_locations', { defaultValue: 'Ubicaciones guardadas' })}
              </Text>
              {fixedPlaces.others.map((loc, i) => (
                <Pressable
                  key={`saved-${i}`}
                  className="flex-row items-center px-3 py-3 rounded-lg"
                  style={{ borderBottomWidth: i < fixedPlaces.others.length - 1 ? 1 : 0, borderBottomColor: tokens.line }}
                  onPress={() => handleSelectMerged({ address: loc.address, latitude: loc.latitude, longitude: loc.longitude, priority: 0, source: 'saved', icon: 'star', distanceKm: null, notes: loc.details ?? null })}
                  accessibilityRole="button"
                >
                  <Ionicons name="star" size={18} color={colors.brand.orange} />
                  <View className="flex-1 ml-3">
                    <Text variant="body" className="font-semibold" numberOfLines={1}>{savedPlaceLabel(loc, placeNames) || shownAddress(loc.address)}</Text>
                    <Text variant="caption" color="tertiary" numberOfLines={1}>{shownAddress(loc.address)}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}

          {/* Recent addresses section. Icon uses brand orange in both
              themes (matches Saved rows above) and text uses explicit
              primary color so dark mode meets WCAG 4.5:1 contrast. */}
          {recentAddresses.length > 0 && (
            <View className="mb-2">
              <Text variant="caption" color="tertiary" className="px-1 mb-1" style={{ fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 11 }}>
                {t('ride.recent_addresses', { defaultValue: 'Recientes' })}
              </Text>
              {recentAddresses.slice(0, 5).map((r, i) => (
                <Pressable
                  key={`recent-${i}`}
                  className="flex-row items-center px-3 py-2.5 rounded-lg"
                  style={{ minHeight: 44 }}
                  onPress={() => handleSelectMerged({ address: r.address, latitude: r.latitude, longitude: r.longitude, priority: 0, source: 'recent', icon: 'time-outline', distanceKm: null, notes: r.notes ?? null })}
                  accessibilityRole="button"
                >
                  <Ionicons name="time-outline" size={16} color={colors.brand.orange} />
                  <Text variant="bodySmall" color="primary" className="flex-1 ml-3 font-medium" numberOfLines={1}>{shownAddress(r.address)}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {/* Predicted destinations ("Sugeridos"). Same contrast fix as
              Recientes — icon orange, text primary in dark mode. */}
          {idlePredictions.length > 0 && (
            <View className="mb-2">
              <Text variant="caption" color="tertiary" className="px-1 mb-1" style={{ fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 11 }}>
                {t('ride.suggestions', { defaultValue: 'Sugeridos' })}
              </Text>
              {idlePredictions.slice(0, 3).map((p, i) => {
                // Exhaustive on purpose (repo rule for enum maps): a new
                // reason from the server must fail tsc here, not silently
                // render as something it is not.
                const REASON_META: Record<import('@tricigo/utils').PredictionReason, { icon: string; chip: string }> = {
                  frequent: { icon: 'star', chip: t('ride.reason_frequent') },
                  time_pattern: { icon: 'time-outline', chip: t('ride.reason_time') },
                  recent: { icon: 'navigate-outline', chip: t('ride.reason_recent') },
                  popular: { icon: 'trending-up-outline', chip: t('ride.reason_popular') },
                };
                const meta = REASON_META[p.reason] ?? REASON_META.recent;
                const [head, ...rest] = shownAddress(p.address).split(', ');
                return (
                  <Pressable
                    key={`pred-${i}`}
                    className="flex-row items-center px-3 py-2.5 rounded-lg"
                    style={{ minHeight: 44 }}
                    onPress={() => handleSelectMerged({ address: p.address, latitude: p.latitude, longitude: p.longitude, priority: 0, source: 'prediction', icon: 'navigate-outline', distanceKm: null })}
                    accessibilityRole="button"
                  >
                    <Ionicons name={meta.icon as never} size={16} color={colors.brand.orange} />
                    <View className="flex-1 ml-3">
                      <Text variant="bodySmall" color="primary" className="font-medium" numberOfLines={1}>{head}</Text>
                      {rest.length > 0 && (
                        <Text variant="caption" color="tertiary" numberOfLines={1}>{rest.join(', ')}</Text>
                      )}
                    </View>
                    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: 'rgba(255,77,0,0.10)' }}>
                      <Text variant="caption" style={{ fontSize: 10, color: isDark ? colors.brand.orange : colors.link.onLight, fontWeight: '600' }}>{meta.chip}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}

          {/* Category quick-searches — unlike history, these always exist.
              A fresh account saw a nearly empty sheet; these give it a
              useful, tappable body from the first session. */}
          <View className="mt-3">
            <Text variant="caption" color="tertiary" className="px-1 mb-2" style={{ fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 11 }}>
              {t('ride.search_categories')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {SEARCH_CATEGORIES.map((c) => (
                <Pressable
                  key={c.key}
                  onPress={() => { void triggerSelection(); handleTextChange(c.term); }}
                  accessibilityRole="button"
                  accessibilityLabel={t(`ride.cat_${c.key}`)}
                  // The width lives in a plain style object: inside a style
                  // function it was dropped and the grid fell to 6 + 2 items
                  // with the labels touching (QA R4-04).
                  style={{ width: categoryWidth, alignItems: 'center', paddingVertical: 10 }}
                >
                  {({ pressed }) => (
                    <View style={{ alignItems: 'center', opacity: pressed ? 0.6 : 1 }}>
                      <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: `${colors.brand.orange}1A`, alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
                        <Ionicons name={CATEGORY_ICONS[c.key]} size={22} color={colors.brand.orange} />
                      </View>
                      <Text variant="caption" color="secondary" style={{ fontSize: 11 }} numberOfLines={1}>
                        {t(`ride.cat_${c.key}`)}
                      </Text>
                    </View>
                  )}
                </Pressable>
              ))}
            </View>
          </View>

          {/* Partner places with fare discounts. The carousel hides itself
              when nothing is in range (or the table is still empty), so it
              costs nothing where the program hasn't launched yet. */}
          <PartnerPlacesCarousel
            latitude={near?.latitude ?? null}
            longitude={near?.longitude ?? null}
            tokens={tokens}
            onSelect={(pl) => handleSelectMerged({
              address: [pl.name, pl.address, pl.municipality].filter(Boolean).join(', '),
              latitude: pl.latitude,
              longitude: pl.longitude,
              priority: 0,
              source: 'recent',
              icon: 'pricetag-outline',
              distanceKm: null,
            })}
          />

          {/* Popular places — proximity-aware, hidden when nothing is near */}
          {nearbyPresets.length > 0 && (
          <View className="mt-3">
            <Text variant="caption" color="secondary" className="mb-2 px-1">
              {t('ride.popular_places', { defaultValue: 'Lugares populares' })}
            </Text>
            {/* Without "handled" the first tap on a place only closed the keyboard. */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View className="flex-row gap-2">
                {nearbyPresets.map((p) => (
                  // The chip is 28 dp high; the touch around it, 44.
                  <Pressable
                    key={p.label}
                    style={{ minHeight: 44, justifyContent: 'center' }}
                    onPress={() => handleSelectPreset(p)}
                    accessibilityRole="button"
                  >
                    <View
                      className={`px-3 py-1.5 rounded-full ${
                        selectedAddress === presetAddress(p)
                          ? 'bg-primary-500'
                          : 'bg-neutral-100 dark:bg-cuban-dark-elev2'
                      }`}
                    >
                      <Text
                        variant="caption"
                        color={selectedAddress === presetAddress(p) ? 'inverse' : 'secondary'}
                      >
                        {p.label}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
          </View>
          )}
        </View>
      )}
    </View>
  );
}

export const AddressSearchInput = React.memo(AddressSearchInputInner);
