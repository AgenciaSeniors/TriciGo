'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { SEARCH_CATEGORIES, categoryQueryCategories, filterCategoryQueryResults, lookupIntersectionPoint, searchAddressSearchBox, searchAddressUnified, newSessionToken, searchPoisSupabase, searchStreetsSupabase, isGenericStreetAddress, parseCubanAddress, parseCornerQuery, suggestCrossStreetsSupabase, searchResultEmoji, searchOriginInCuba, SEARCH_DEBOUNCE_MS, cleanPlaceName, completeAddress, isCoordinateText, isSameText, isSamePlace, ownName, pickedLabel, savedPlaceLabel, usableStoredAddress } from '@tricigo/utils';
import type { StreetLine } from '@tricigo/utils';
import { getSupabaseClient } from '@tricigo/api';
import { useShownAddress } from '@/lib/useShownAddress';
import { fromNominatim, fromSearchBox, mergeAddressResults, type AddressResult, type NominatimItem } from '@/lib/addressResults';

// suggestCrossStreets and parseCubanAddress imported from @tricigo/utils (Supabase-backed, ~5ms)

const CATEGORY_ICONS = {
  hospitals: '🏥',
  pharmacies: '💊',
  restaurants: '🍽️',
  hotels: '🏨',
  parks: '🌳',
  terminals: '🚌',
  banks: '🏦',
  cafes: '☕',
};

interface SavedLocationItem {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Fixed slot from the profile (00578); the label is only a fallback. */
  kind?: 'home' | 'work' | 'other' | string;
  details?: string | null;
}

/**
 * What the box hands its parent when the rider picks a row (review round 1,
 * B12): the public place and, apart, the private details of a saved place,
 * which only go to the driver's note of that endpoint.
 */
export interface PickedAddressResult extends AddressResult {
  /** Where the pick came from. */
  pickSource?: 'search' | 'recent' | 'saved' | 'prediction';
  /** Saved place details for the driver. Never shown, saved to recents nor sent as an address. */
  details?: string | null;
  /**
   * The place's own name, or '' when it has none. `place_name` may be a
   * display fallback ("Punto en el mapa", the address itself) that is never
   * sent as a name.
   */
  displayName?: string;
}

interface AddressAutocompleteProps {
  label?: string;
  placeholder?: string;
  value?: string;
  onSelect: (result: PickedAddressResult) => void;
  /**
   * The rider edited the text (review round 1, B09): the previous pick no
   * longer describes the field. The parent drops its point and waits for a
   * new pick, and passes `value` undefined while the rider types.
   */
  onEdit?: (text: string) => void;
  onClear?: () => void;
  mapboxToken: string;
  savedLocations?: SavedLocationItem[];
  /** Predicted destinations from ride history (shown as a tier when the field
   *  is empty, like the mobile AddressSearchInput priority tier). */
  predictions?: { address: string; latitude: number; longitude: number }[];
  proximity?: { latitude: number; longitude: number };
  /** Label-only cross-street enrichment. Must NOT return coordinates: rows keep their own. */
  enrichAddress?: (lat: number, lng: number) => Promise<StreetLine | null>;
}

function getSavedIcon(loc: SavedLocationItem): string {
  if (loc.kind === 'home') return '🏠';
  if (loc.kind === 'work') return '🏢';
  const lower = loc.label.toLowerCase();
  if (lower.includes('casa') || lower.includes('home')) return '🏠';
  if (lower.includes('trabajo') || lower.includes('work') || lower.includes('oficina')) return '🏢';
  if (lower.includes('gym') || lower.includes('gimnasio')) return '🏋️';
  if (lower.includes('escuela') || lower.includes('school') || lower.includes('universidad')) return '🎓';
  return '⭐';
}

// CubanParsed and parseCubanAddress imported from @tricigo/utils

function highlightMatch(text: string, query: string): React.ReactNode {
  if (!query || query.length < 1) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <strong style={{ color: 'var(--primary-text)', fontWeight: 700 }}>{text.slice(idx, idx + query.length)}</strong>
      {text.slice(idx + query.length)}
    </>
  );
}

/** The fields a recent keeps: never comparison data, aliases or notes. */
function recentEntry(r: AddressResult): AddressResult {
  return { address: r.address, latitude: r.latitude, longitude: r.longitude, place_name: r.place_name };
}

/** A recent as a place: its composed label and its point. */
function placeOf(r: AddressResult) {
  return { address: pickedLabel({ displayName: r.place_name, address: r.address }), latitude: r.latitude, longitude: r.longitude };
}

function getResultIcon(result: AddressResult): string {
  return searchResultEmoji(result);
}

/**
 * The secondary line of a row: its address when it says something the name
 * does not. Equal text is not repeated, and only a complete leading segment
 * equal to the name is removed, never part of a word or a house number.
 */
function formatSecondaryAddress(result: AddressResult): string {
  const full = (result.address || '').trim();
  const name = (result.place_name || '').trim();
  if (!full || isCoordinateText(full) || isSameText(full, name)) return '';
  const segments = full.split(',');
  if (segments.length > 1 && isSameText(segments[0]!, name)) {
    return segments.slice(1).join(',').trim();
  }
  return full;
}

export function AddressAutocomplete({ label, placeholder, value, onSelect, onEdit, onClear, mapboxToken, savedLocations, predictions, proximity, enrichAddress }: AddressAutocompleteProps) {
  const { t } = useTranslation('web');
  // TG-105: stored places (recents, saved, suggestions) may carry text written
  // before addresses were cleaned. Shown cleaned, never a Plus code or a raw
  // coordinate, and committed cleaned.
  const noAddress = t('common:location.no_address', { defaultValue: 'Punto en el mapa' });
  const { shownAddress, shownName } = useShownAddress();
  // A row that was only a Plus code far from everything is named by its point.
  const rowName = (r: AddressResult): string => shownName(r.place_name);
  const placeNames = {
    home: t('common:profile.location_kind_home', { defaultValue: 'Casa' }),
    work: t('common:profile.location_kind_work', { defaultValue: 'Trabajo' }),
  };
  const storedResult = (address: string, latitude: number, longitude: number, placeName?: string): PickedAddressResult => {
    const usable = usableStoredAddress(address, { latitude, longitude });
    // A place without an address is committed as its coordinate (the ride
    // backstop resolves it on the server); the input shows "Punto en el mapa".
    const shown = shownAddress(usable);
    // A name that is the start of its own address ("402 Cuba") is shown by the
    // address, so the two never disagree.
    const name = cleanPlaceName(ownName({ displayName: placeName, address }), address);
    return { address: usable, latitude, longitude, place_name: name || shown, displayName: name };
  };
  const [query, setQuery] = useState(value || '');
  const [results, setResults] = useState<AddressResult[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const searchIdRef = useRef(0); // Race condition prevention
  // TG-126: the query whose search has settled; the empty message shows only for it.
  const [settledQuery, setSettledQuery] = useState<string | null>(null);
  // Bumped when the cache is cleared, so a response already in flight does not refill it.
  const cacheGenRef = useRef(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dropdownVisible, setDropdownVisible] = useState(false);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useRef(`address-listbox-${Math.random().toString(36).slice(2, 9)}`).current;
  const mapboxCacheRef = useRef<Map<string, AddressResult[]>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  // PR C of POI parity — Google Places session token. Lazy-init on first
  // keystroke, reset on select / clear / empty input. Reused for every
  // keystroke + the Place Details lookup in one billable session.
  const sessionTokenRef = useRef<string | null>(null);
  const [recentAddresses, setRecentAddresses] = useState<AddressResult[]>([]);
  // Review round 1 (B04, B05): every row of the list belongs to one query and
  // one origin. The rows of another pair are never picked, by Enter or click.
  const effectiveOrigin = searchOriginInCuba(proximity ?? null);
  const originKey = effectiveOrigin ? `${effectiveOrigin.latitude},${effectiveOrigin.longitude}` : 'national';
  const originKeyRef = useRef(originKey);
  originKeyRef.current = originKey;
  const pairKey = (q: string, origin = originKeyRef.current) => `${origin}|${q}`;
  const [resultsKey, setResultsKey] = useState<string | null>(null);
  // Whether the text in the box is a pick (or the parent's value), not a search in progress.
  const committedRef = useRef(true);
  const queryRef = useRef(query);
  queryRef.current = query;

  // Clear Mapbox cache when proximity changes (results are location-dependent)
  useEffect(() => {
    mapboxCacheRef.current.clear();
    ++cacheGenRef.current;
  }, [proximity?.latitude, proximity?.longitude]);

  // Review round 1 (B04): a new origin ends the search of the previous one
  // (debounce, request and enrichment) and, while the rider is still
  // searching, runs the current text again from the new origin.
  const firstOriginRef = useRef(true);
  useEffect(() => {
    if (firstOriginRef.current) { firstOriginRef.current = false; return; }
    ++searchIdRef.current;
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
    setSettledQuery(null);
    // B05: a list of the previous origin is not selectable even if the origin
    // comes back before the new search answers.
    setResultsKey(null);
    const q = queryRef.current;
    if (committedRef.current || q.length === 0) { setLoading(false); return; }
    setLoading(true);
    debounceRef.current = setTimeout(() => searchRef.current(q), SEARCH_DEBOUNCE_MS);
  }, [originKey]);

  // Nothing in flight outlives the box.
  useEffect(() => () => {
    ++searchIdRef.current;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    abortRef.current?.abort();
  }, []);

  // Load recent addresses from localStorage on mount (with validation)
  useEffect(() => {
    try {
      const stored = localStorage.getItem('tricigo_recent_addresses');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          setRecentAddresses(parsed.filter((r: unknown): r is AddressResult => {
            if (!r || typeof r !== 'object') return false;
            const x = r as Record<string, unknown>;
            return typeof x.latitude === 'number' && isFinite(x.latitude as number)
              && typeof x.longitude === 'number' && isFinite(x.longitude as number)
              && typeof x.place_name === 'string';
          }).map(recentEntry));
        }
      }
    } catch { /* ignore */ }
  }, []);

  // Update query when value prop changes. While the rider types, the parent
  // passes undefined (onEdit), so its rerenders never replace the text.
  useEffect(() => {
    if (value !== undefined) {
      setQuery(value);
      committedRef.current = true;
    }
  }, [value]);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Animate dropdown open/close
  useEffect(() => {
    if (isOpen) {
      // Trigger opacity transition on next frame
      requestAnimationFrame(() => setDropdownVisible(true));
    } else {
      setDropdownVisible(false);
    }
  }, [isOpen]);

  // Scroll active item into view
  useEffect(() => {
    if (activeIndex >= 0 && listboxRef.current) {
      const item = listboxRef.current.children[activeIndex] as HTMLElement | undefined;
      item?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  async function searchNominatimEnhanced(q: string, signal?: AbortSignal): Promise<AddressResult[]> {
    // Own timeout so a stalled 3G request can't hang the search spinner forever
    // (this is a direct external fetch, outside the Supabase client's timeout
    // wrapper). Combine it with the caller's abort signal.
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    const onAbort = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) ctrl.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      // Use all-Cuba viewbox — Nominatim still filters by countrycodes=cu
      const viewbox = '-84.95,19.8,-74.13,23.3'; // All Cuba
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&countrycodes=cu&limit=8&viewbox=${viewbox}&bounded=0&addressdetails=1&namedetails=1&extratags=1`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'es' }, signal: ctrl.signal });
      if (!res.ok) return [];
      const data: unknown = await res.json();
      if (!Array.isArray(data)) return [];
      // TG-126: in the provider shape and cleaned like Google and Mapbox rows.
      return (data as NominatimItem[]).map(fromNominatim).filter((r): r is AddressResult => r !== null);
    } catch {
      return [];
    } finally {
      clearTimeout(timeout);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  // PR 4 of POI parity — Google Places (best Cuban coverage) → Mapbox
  // SearchBox fallback via the unified helper. We cache the merged
  // results so subsequent same-query renders skip both providers.
  const fetchSearchBox = useCallback(async (q: string, signal?: AbortSignal, categorySearch = false): Promise<AddressResult[]> => {
    // TG-126: cached per origin, and never refilled after the cache was cleared.
    const origin = searchOriginInCuba(proximity ?? null);
    const key = `${origin ? `${origin.latitude},${origin.longitude}` : 'national'}|${q}`;
    const cached = mapboxCacheRef.current.get(key);
    if (cached) return cached;
    const generation = cacheGenRef.current;
    try {
      const results = await searchAddressUnified(q, getSupabaseClient(), proximity ?? null, signal, 10, sessionTokenRef.current ?? undefined);
      const items: AddressResult[] = results.map((r) => fromSearchBox(r));
      if (generation === cacheGenRef.current && !signal?.aborted) mapboxCacheRef.current.set(key, items);
      return items;
    } catch (err: any) {
      if (err?.name === 'AbortError' || categorySearch) return [];
      // Hard fallback: if unified fails entirely, hit Mapbox SearchBox directly
      try {
        const fallback = await searchAddressSearchBox(q, proximity ?? null, signal, 10);
        return fallback.map((r) => fromSearchBox(r, 'mapbox'));
      } catch {
        return [];
      }
    }
  }, [proximity]);

  const search = useCallback(async (q: string) => {
    if (q.length < 1) { setResults([]); setIsOpen(false); return; }

    const thisSearchId = ++searchIdRef.current; // Track this search
    // The pair this search answers (review round 1, B04 and B05).
    const thisKey = pairKey(q);
    // Abort any in-flight requests from previous searches
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    // Keep the original intent when an unresolved address falls back to its street.
    const originalQuery = q;

    try {
      const categorySearch = categoryQueryCategories(originalQuery) !== null;
      const cubanParsed = categorySearch ? null : parseCubanAddress(q);

      // ─── PATH 1: PARTIAL CUBAN (user typing "Lindero e/ Clavel y ") ───
      if (cubanParsed?.partial && proximity) {
        const crossStreets = await suggestCrossStreetsSupabase(cubanParsed.main, proximity);
        if (searchIdRef.current !== thisSearchId) return; // Stale — discard
        if (crossStreets.length > 0) {
          // TEXT COMPLETIONS, not places: suggest_cross_streets returns street
          // names with no geometry. needsResolution makes handleSelect complete
          // the input instead of committing; the NaN coordinates make sure a
          // path that ignored the flag fails loudly rather than booking a ride
          // to a plausible-looking wrong point. These used to carry `proximity`
          // — the rider's own position — which is how a destination silently
          // became an address ~1.5 km away.
          const suggestions: AddressResult[] = crossStreets.map(cs => {
            const addr = cubanParsed.partial === 'waiting_cross2'
              ? `${cubanParsed.main} e/ ${cubanParsed.cross1} y ${cs}`
              : `${cubanParsed.main} e/ ${cs}`;
            return { address: addr, latitude: NaN, longitude: NaN, place_name: addr, needsResolution: true };
          });
          setResults(suggestions.slice(0, 5));
          setResultsKey(thisKey);
          setIsOpen(true);
          setActiveIndex(-1);
          setLoading(false);
          return;
        }
      }

      // ─── PATH 2: COMPLETE CUBAN ("Reina entre Campanario y Lealtad") ───
      // ONLY run findIntersection — NO Mapbox (avoids irrelevant results)
      if (cubanParsed && !cubanParsed.partial && cubanParsed.cross1) {
        const intersection = await lookupIntersectionPoint(
          cubanParsed.main, cubanParsed.cross1, cubanParsed.cross2, proximity || undefined,
        );
        if (searchIdRef.current !== thisSearchId) return; // Stale
        if (intersection) {
          setResults([{
            address: intersection.address,
            latitude: intersection.latitude,
            longitude: intersection.longitude,
            place_name: intersection.address,
          }]);
          setResultsKey(thisKey);
          setIsOpen(true);
          setActiveIndex(-1);
          setLoading(false);
          return;
        }
        // Cuban intersection lookup failed — try searching by main street name instead
        // This gives contextual results rather than garbage from searching "X entre Y y Z"
        q = cubanParsed.main;
      }

      // ─── PATH 3: NORMAL SEARCH — Search Box + Supabase POIs + Supabase streets + Nominatim in parallel ───
      // TG-126 (F29): a "23 y 12" / "23 esq. 12" query also asks for its corner,
      // alongside the other sources. A miss leaves the normal list intact.
      const corner = !categorySearch && !cubanParsed ? parseCornerQuery(q) : null;
      const [searchBoxSettled, poisSettled, streetsSettled, nominatimSettled, cornerSettled] = await Promise.allSettled([
        fetchSearchBox(q, controller.signal, categorySearch),
        searchPoisSupabase(q, proximity ?? null, 10, controller.signal).then((items) => items.map((r) => fromSearchBox(r, 'supabase'))),
        searchStreetsSupabase(q, proximity ?? null, 8).then((items) =>
          items.map((r) => ({ ...fromSearchBox(r, 'supabase'), place_name: r.place_name || r.address }))),
        searchNominatimEnhanced(q, controller.signal),
        corner
          ? lookupIntersectionPoint(corner.main, corner.cross1, undefined, searchOriginInCuba(proximity ?? null) ?? undefined)
          : Promise.resolve(null),
      ]);
      if (searchIdRef.current !== thisSearchId) return;

      const value = <T,>(settled: PromiseSettledResult<T[]>): T[] => (settled.status === 'fulfilled' ? settled.value : []);
      // TG-126: one pure merge (lib/addressResults): category filter per source,
      // fresh-row eligibility, the nearby rule, street anchor, venues before
      // streets, distinct neighbours kept, ranking and cap.
      const initial = mergeAddressResults({
        query: originalQuery,
        searchedQuery: q,
        origin: proximity ?? null,
        searchBox: value(searchBoxSettled),
        pois: value(poisSettled),
        streets: value(streetsSettled),
        nominatim: value(nominatimSettled),
        corner: cornerSettled.status === 'fulfilled' ? cornerSettled.value : null,
        categorySearch,
      });
      setResults(initial);
      setResultsKey(thisKey);
      setIsOpen(true);
      setActiveIndex(-1);

      // BACKGROUND: Enrich top 3 results with cross-streets
      if (enrichAddress && initial.length > 0) {
        const enrichPromises = initial.map(async (r, idx) => {
          // TG-105: a row whose provider address was a Plus code is enriched
          // wherever it sits; the others only in the top 3.
          if (idx >= 3 && !r.addressNeedsStreet) return null;
          try {
            const enriched = await enrichAddress(r.latitude, r.longitude);
            if (enriched && searchIdRef.current === thisSearchId) {
              // A row whose address was a Plus code takes any Cuban street
              // line; a street row, its block. Not named POIs like hotels.
              const named = !!ownName({ displayName: r.place_name, address: r.address });
              const isStreetRow = !named && isGenericStreetAddress(r.address) && enriched.street.includes(' e/ ');
              if (!r.addressNeedsStreet && !isStreetRow) return null;
              // The line only adds to the address (TG-105), and the address is
              // what the ride is created with. A venue keeps its name; a row
              // without one is named by its address. The row keeps its own
              // coordinates: see enrichWithCrossStreets().
              const address = completeAddress(r.address, enriched);
              return { idx, place_name: named ? r.place_name : address, address };
            }
          } catch { /* ignore */ }
          return null;
        });
        Promise.allSettled(enrichPromises).then((settled) => {
          if (searchIdRef.current !== thisSearchId) return;
          setResults(prev => {
            const updated = [...prev];
            for (const s of settled) {
              if (s.status === 'fulfilled' && s.value) {
                const { idx, place_name, address } = s.value;
                if (updated[idx]) {
                  updated[idx] = { ...updated[idx], place_name, address, addressNeedsStreet: undefined };
                }
              }
            }
            return updated;
          });
        });
      }
    } catch {
      if (searchIdRef.current === thisSearchId) { setResults([]); setResultsKey(thisKey); }
    } finally {
      if (searchIdRef.current === thisSearchId) {
        setLoading(false);
        setSettledQuery(thisKey);
      }
    }
  }, [proximity, fetchSearchBox, enrichAddress]);
  // Timers call the search of the latest render, with the latest origin (B04).
  const searchRef = useRef(search);
  searchRef.current = search;

  function changeQuery(val: string) {
    ++searchIdRef.current;
    // The text is no longer the pick (review round 1, B09).
    committedRef.current = false;
    onEdit?.(val);
    setSettledQuery(null);
    // Review round 2 (B05): every edit ends the selectable generation. Only the
    // search started for this edit publishes a key again, so a list left from
    // an earlier text is never picked, even when the text comes back to it.
    setResultsKey(null);
    setResults((previous) => filterCategoryQueryResults(previous, val));
    setActiveIndex(-1);
    setQuery(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
    if (val.length === 0) {
      setLoading(false);
      setResults([]);
      setIsOpen(false);
      // Empty input ends the typeahead session.
      sessionTokenRef.current = null;
      return;
    }
    // Lazy-init the session token on the first non-empty keystroke.
    if (sessionTokenRef.current === null) {
      sessionTokenRef.current = newSessionToken();
    }
    debounceRef.current = setTimeout(() => searchRef.current(val), SEARCH_DEBOUNCE_MS);
  }

  function saveToRecent(result: AddressResult) {
    try {
      const stored = localStorage.getItem('tricigo_recent_addresses');
      const parsed: unknown = stored ? JSON.parse(stored) : [];
      const recents: AddressResult[] = Array.isArray(parsed) ? (parsed as AddressResult[]).map(recentEntry) : [];
      const entry = recentEntry(result);
      // R01: one place is its composed text and its point (isSamePlace), so two
      // houses a few metres apart both stay and a repeated pick moves to the front.
      const filtered = recents.filter((r) => !isSamePlace(placeOf(r), placeOf(entry)));
      // Add to front, keep max 5
      const updated = [entry, ...filtered].slice(0, 5);
      localStorage.setItem('tricigo_recent_addresses', JSON.stringify(updated));
      setRecentAddresses(updated);
    } catch { /* ignore */ }
  }

  function handleSelect(result: PickedAddressResult) {
    // A cross-street suggestion is a TEXT COMPLETION with no geometry. Put it
    // back in the input and re-search: once it reads "X e/ Y y Z" the complete
    // Cuban-address path resolves real coordinates. Never commit these.
    if (result.needsResolution
        || !Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) {
      ++searchIdRef.current;
      committedRef.current = false;
      setSettledQuery(null);
      setResultsKey(null);
      setQuery(result.place_name);
      setActiveIndex(-1);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => searchRef.current(result.place_name), SEARCH_DEBOUNCE_MS);
      return;
    }

    const picked: PickedAddressResult = { ...result, place_name: rowName(result), received: undefined };
    cancelSearch();
    setQuery(picked.place_name); // Show immediately
    setIsOpen(false);
    setActiveIndex(-1);
    // Session ends on selection — drop the Google Places session token so
    // the next search starts a fresh billable session.
    sessionTokenRef.current = null;

    // TG-105: a row that reads "X e/ Y y Z" used to be looked up again here and
    // take the point the lookup gave. Every row that gets this far has its own
    // coordinates (a typed block is resolved by the search, a suggestion
    // without geometry went back to the box above), and the text may only be
    // the street line written for that point: looking it up moved the pin to
    // the middle of a block found by name up to 5 km away, and dropped a house
    // number. The row keeps its point.
    //
    // Pass through immediately (no blocking enrichment).
    // The booking page will do background reverseGeocode to add cross-streets.
    // This prevents the bug where enriched address text didn't match pin coordinates.
    committedRef.current = true;
    // Saved places go to recents by their public address only (B12).
    saveToRecent(picked);
    onSelect(picked);
  }

  /** A search row is picked only while it answers the current text and origin (B05). */
  function selectSearchRow(result: AddressResult) {
    if (resultsKey !== pairKey(query, originKey)) return;
    handleSelect({ ...result, pickSource: 'search', displayName: rowName(result) });
  }

  /** Ends any search in flight or waiting for the debounce (TG-126). */
  function cancelSearch() {
    ++searchIdRef.current;
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
    setLoading(false);
    setSettledQuery(null);
  }

  function handleClear() {
    cancelSearch();
    setQuery('');
    setResults([]);
    setIsOpen(false);
    setActiveIndex(-1);
    sessionTokenRef.current = null;
    inputRef.current?.focus();
    onClear?.();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!isOpen) return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : results.length - 1));
        break;
      case 'Enter':
        e.preventDefault();
        if (activeIndex >= 0 && results[activeIndex]) {
          selectSearchRow(results[activeIndex]);
        } else if (results.length > 0) {
          selectSearchRow(results[0]);
        }
        break;
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        setActiveIndex(-1);
        break;
    }
  }

  // TG-126 (F36): the empty message shows once the current nonblank search
  // settled with nothing, short queries included, never during the debounce.
  const currentKey = pairKey(query, originKey);
  const resultsCurrent = resultsKey === currentKey;
  const showNoResults = query.trim().length > 0 && settledQuery === currentKey && !loading && results.length === 0 && isOpen;
  const showDropdown = isOpen && (results.length > 0 || showNoResults || query.length === 0);
  const activeDescendant = activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined;

  return (
    <div
      ref={containerRef}
      role="combobox"
      aria-expanded={showDropdown}
      aria-haspopup="listbox"
      aria-owns={listId}
      style={{ position: 'relative' }}
    >
      {label && (
        <label
          style={{
            display: 'block',
            marginBottom: '0.25rem',
            fontSize: '0.85rem',
            fontWeight: 600,
            color: 'var(--text-secondary)',
          }}
        >
          {label}
        </label>
      )}

      {/* Input wrapper */}
      <div style={{ position: 'relative' }}>
        {/* Search icon */}
        <div
          style={{
            position: 'absolute',
            left: '12px',
            top: '50%',
            transform: 'translateY(-50%)',
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            color: 'var(--text-tertiary)',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </div>

        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => changeQuery(e.target.value)}
          onFocus={() => {
            // Empty searches always offer category shortcuts, including new accounts.
            if (query.length === 0) {
              setIsOpen(true);
            } else if (results.length > 0 || (settledQuery === currentKey && !loading)) {
              setIsOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder || t('web.address_placeholder', { defaultValue: 'Buscar dirección...' })}
          aria-label={label || t('web.address_placeholder', { defaultValue: 'Buscar dirección...' })}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={activeDescendant}
          style={{
            width: '100%',
            height: 48,
            paddingLeft: 40,
            paddingRight: loading || query ? 72 : 12,
            paddingTop: 0,
            paddingBottom: 0,
            borderRadius: showDropdown ? '12px 12px 0 0' : 12,
            border: '1px solid var(--border)',
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            fontSize: '0.9rem',
            boxSizing: 'border-box',
            boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
            outline: 'none',
            transition: 'border-radius 0.15s ease',
          }}
        />

        {/* Right side: spinner + clear button */}
        <div
          style={{
            position: 'absolute',
            right: '8px',
            top: '50%',
            transform: 'translateY(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          {/* Loading spinner */}
          {loading && (
            <div
              style={{
                width: 18,
                height: 18,
                border: '2px solid var(--border)',
                borderTopColor: 'var(--primary)',
                borderRadius: '50%',
                animation: 'address-spin 0.6s linear infinite',
              }}
            />
          )}

          {/* Clear button */}
          {query.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              aria-label={t('rider:ride.clear_search_a11y', { defaultValue: 'Borrar búsqueda' })}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 28,
                height: 28,
                borderRadius: '50%',
                border: 'none',
                background: 'var(--border-light)',
                cursor: 'pointer',
                color: 'var(--text-tertiary)',
                padding: 0,
                transition: 'background 0.15s',
              }}
              onMouseOver={(e) => (e.currentTarget.style.background = 'var(--border)')}
              onMouseOut={(e) => (e.currentTarget.style.background = 'var(--border-light)')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Dropdown */}
      {showDropdown && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            margin: 0,
            padding: 0,
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            borderTop: 'none',
            borderRadius: '0 0 12px 12px',
            zIndex: 100,
            maxHeight: 260,
            overflowY: 'auto',
            boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
            opacity: dropdownVisible ? 1 : 0,
            transition: 'opacity 0.15s ease',
          }}
        >
          <ul id={listId} ref={listboxRef} role="listbox" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
            {/* Predicted destinations (from ride history) when query is empty */}
            {query.length === 0 && predictions && predictions.length > 0 && (
              <>
                <li style={{ padding: '0.5rem 0.75rem', fontSize: '0.7rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {t('web.suggested_destinations', { defaultValue: 'Sugeridos para ti' })}
                </li>
                {predictions.slice(0, 3).map((p, i) => (
                  <li
                    key={`pred-${i}`}
                    role="option"
                    onClick={() => handleSelect({ ...storedResult(p.address, p.latitude, p.longitude), pickSource: 'prediction' })}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.65rem 0.75rem', minHeight: 48, cursor: 'pointer', transition: 'background 0.1s ease' }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(var(--primary-rgb, 255,140,0), 0.08)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <span style={{ flexShrink: 0, fontSize: '1.1rem' }} aria-hidden="true">⭐</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 500, fontSize: '0.88rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownAddress(p.address)}</div>
                    </div>
                  </li>
                ))}
              </>
            )}
            {/* Saved locations when query is empty */}
            {query.length === 0 && savedLocations && savedLocations.length > 0 && (
              <>
                <li style={{ padding: '0.5rem 0.75rem', fontSize: '0.7rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {t('web.saved_locations_header', { defaultValue: 'Ubicaciones guardadas' })}
                </li>
                {savedLocations.map((loc, i) => (
                  <li
                    key={`saved-${i}`}
                    role="option"
                    aria-selected={i === activeIndex}
                    onClick={() => handleSelect({
                      // B12: the alias is the owner's, never the place's name.
                      ...storedResult(loc.address, loc.latitude, loc.longitude),
                      pickSource: 'saved',
                      details: loc.details?.trim() || null,
                    })}
                    onMouseEnter={() => setActiveIndex(i)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.6rem',
                      padding: '0.65rem 0.75rem',
                      minHeight: 48,
                      cursor: 'pointer',
                      background: i === activeIndex ? 'rgba(var(--primary-rgb, 255,140,0), 0.08)' : 'transparent',
                      borderBottom: i < savedLocations.length - 1 ? '1px solid var(--border-light)' : 'none',
                      transition: 'background 0.1s ease',
                    }}
                  >
                    <span style={{ flexShrink: 0, fontSize: '1.2rem' }} aria-hidden="true">{getSavedIcon(loc)}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-primary)' }}>{savedPlaceLabel(loc, placeNames)}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginTop: '0.1rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownAddress(loc.address)}</div>
                    </div>
                  </li>
                ))}
              </>
            )}
            {/* Recent addresses when query is empty */}
            {query.length === 0 && recentAddresses.length > 0 && (
              <>
                <li style={{ padding: '0.5rem 0.75rem', fontSize: '0.7rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  {t('rider:ride.recent_addresses', { defaultValue: 'Recientes' })}
                </li>
                {recentAddresses.map((r, i) => {
                  const stored = storedResult(r.address, r.latitude, r.longitude, r.place_name);
                  return (
                  <li
                    key={`recent-${i}`}
                    role="option"
                    onClick={() => handleSelect({ ...stored, pickSource: 'recent' })}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.6rem',
                      padding: '0.65rem 0.75rem',
                      minHeight: 48,
                      cursor: 'pointer',
                      transition: 'background 0.1s ease',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(var(--primary-rgb, 255,140,0), 0.08)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <span style={{ flexShrink: 0, fontSize: '1.1rem' }} aria-hidden="true">🕐</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 500, fontSize: '0.88rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stored.place_name}</div>
                      {stored.place_name !== stored.address && stored.place_name !== noAddress && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginTop: '0.1rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shownAddress(r.address)}</div>
                      )}
                    </div>
                  </li>
                  );
                })}
              </>
            )}
            {/* Search results */}
            {query.length > 0 && results.length > 0 ? (
              results.map((r, i) => (
                <li
                  key={i}
                  id={`${listId}-option-${i}`}
                  role="option"
                  aria-selected={i === activeIndex}
                  aria-disabled={resultsCurrent ? undefined : true}
                  onClick={() => selectSearchRow(r)}
                  onMouseEnter={() => setActiveIndex(i)}
                  style={{
                    opacity: resultsCurrent ? 1 : 0.5,
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.6rem',
                    padding: '0.65rem 0.75rem',
                    minHeight: 48,
                    cursor: 'pointer',
                    background: i === activeIndex ? 'rgba(var(--primary-rgb, 255,140,0), 0.08)' : 'transparent',
                    borderBottom: i < results.length - 1 ? '1px solid var(--border-light)' : 'none',
                    transition: 'background 0.1s ease',
                    boxSizing: 'border-box',
                  }}
                >
                  <span
                    style={{
                      flexShrink: 0,
                      fontSize: '1.1rem',
                      lineHeight: '1.4',
                      marginTop: '0.05rem',
                    }}
                    aria-hidden="true"
                  >
                    {getResultIcon(r)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 500,
                        fontSize: '0.88rem',
                        color: 'var(--text-primary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {highlightMatch(rowName(r), query)}
                    </div>
                    {(() => {
                      const secondary = shownAddress(formatSecondaryAddress(r));
                      if (!secondary || isSameText(secondary, rowName(r))) return null;
                      return (
                        <div
                          style={{
                            fontSize: '0.75rem',
                            color: 'var(--text-tertiary)',
                            marginTop: '0.1rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {secondary}
                        </div>
                      );
                    })()}
                  </div>
                </li>
              ))
            ) : showNoResults ? (
              <li
                style={{
                  padding: '1rem 0.75rem',
                  textAlign: 'center',
                  fontSize: '0.85rem',
                  color: 'var(--text-tertiary)',
                }}
              >
                {t('web.address_no_results', { defaultValue: 'No se encontraron direcciones' })}
              </li>
            ) : null}
            {/* PR 4 of POI parity — TOS attribution for Google/Mapbox results */}
            {results.length > 0 && (() => {
              const hasGoogle = results.some(r => r.source === 'google');
              const hasMapbox = results.some(r => r.source === 'mapbox' || r.source === 'searchbox');
              const label = hasGoogle && hasMapbox
                ? 'Powered by Google + © Mapbox'
                : hasGoogle ? 'Powered by Google'
                : hasMapbox ? '© Mapbox'
                : null;
              if (!label) return null;
              return (
                <li style={{
                  padding: '0.4rem 0.75rem',
                  fontSize: '0.7rem',
                  fontStyle: 'italic',
                  color: 'var(--text-tertiary)',
                  borderTop: '1px solid var(--border-subtle)',
                }}>{label}</li>
              );
            })()}
          </ul>
          {query.length === 0 && (
            <div role="group" aria-label={t('web.search_categories')} style={{ padding: 12 }}>
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.75rem', marginBottom: 8 }}>
                {t('web.search_categories')}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {SEARCH_CATEGORIES.map((category) => (
                  <button
                    key={category.key}
                    type="button"
                    aria-label={t(`web.cat_${category.key}`)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => changeQuery(category.term)}
                    style={{ minHeight: 44, padding: 8, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)', cursor: 'pointer' }}
                  >
                    <span aria-hidden="true">{CATEGORY_ICONS[category.key]}</span>{' '}
                    {t(`web.cat_${category.key}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CSS spinner animation */}
      <style>{`
        @keyframes address-spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
