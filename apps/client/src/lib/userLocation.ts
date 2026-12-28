// ============================================================
// TriciGo — rider location helpers
//
// Unlike the driver app, the client has no global location store: views
// hand the last known position to each other through AsyncStorage. These
// helpers are that contract in one place.
// ============================================================

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { isDatedLongAgo, newFix, recentPosition, type FixAccuracy } from './latestPosition';
import { isPrecise } from './positionReading';

export const LAST_KNOWN_LOCATION_KEY = 'last_known_location';

/** A phone indoors, or without signal, may never answer. */
const FIX_TIMEOUT_MS = 15_000;

function withTimeLimit<T>(ask: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), FIX_TIMEOUT_MS); });
  return Promise.race([ask, limit]).finally(() => clearTimeout(timer));
}

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Read the cached position. Returns null when absent, malformed, or
 *  carrying non-finite coordinates. */
export async function readCachedLocation(): Promise<LatLng | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_KNOWN_LOCATION_KEY);
    if (!raw) return null;
    const { latitude, longitude } = JSON.parse(raw);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return { latitude, longitude };
  } catch {
    return null;
  }
}

/** Persist a position for other views and future cold starts. Best-effort. */
export async function cacheLocation(loc: LatLng): Promise<void> {
  try {
    await AsyncStorage.setItem(LAST_KNOWN_LOCATION_KEY, JSON.stringify(loc));
  } catch {
    /* best-effort */
  }
}

/**
 * Resolve a fresh position: the one the app asked for in the last two minutes (instant), then
 * an actual fix. The position the phone has stored can be hours old and only its date tells,
 * which a change of the hour makes lie: "Centrar en mi ubicación" would take the pin there
 * (TG-355). What the phone answers is taken unless its own date says it is old: it only moves a
 * map, and "Solicitar" has its own proof (noteNewFix). There is a time limit: a phone that never
 * answered left that button off for good (TG-8). The result is written to the cache. `approximate`:
 * the rider can be somewhere else, too far for it to say that they are at a pickup.
 *
 * Does NOT prompt for permission — callers that need the prompt request it
 * themselves so they control the UX around a denial.
 */
export async function getFreshPosition(
  accuracy: FixAccuracy = Location.Accuracy.Balanced,
): Promise<(LatLng & { approximate?: true }) | null> {
  try {
    let known: LatLng & { accuracy?: number | null } | null = recentPosition();
    if (!known) {
      const askedOn = Date.now();
      const fix = await withTimeLimit(newFix({ accuracy }));
      known = fix && !isDatedLongAgo(fix, askedOn) ? fix.coords : null;
    }
    if (!known) return null;
    const { latitude, longitude } = known;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    const loc = { latitude, longitude };
    void cacheLocation(loc);
    return isPrecise(known) ? loc : { ...loc, approximate: true };
  } catch {
    return null;
  }
}

/**
 * BUG-282 — two-stage map centering as [lng, lat], ready for Mapbox.
 *
 * Stage 1 reads the cache so the map opens on the right city in the first
 * frame; stage 2 overrides it with a real fix. Stage 2 is what saves a
 * first-ever install (empty cache) or a rider who changed cities from
 * opening at the demo/Havana fallback.
 *
 * Assumes permission was already granted elsewhere: it only reads the
 * status, never prompts.
 */
export function useTwoStageUserCenter(enabled: boolean): [number, number] | null {
  const [center, setCenter] = useState<[number, number] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    // Stage 1 — cache (instant, no GPS hardware wait)
    void readCachedLocation().then((cached) => {
      if (cancelled || !cached) return;
      setCenter([cached.longitude, cached.latitude]);
    });

    // Stage 2 — real fix (overrides the cache once it lands)
    void (async () => {
      const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (cancelled || perm?.status !== 'granted') return;
      const fresh = await getFreshPosition();
      if (cancelled || !fresh) return;
      setCenter([fresh.longitude, fresh.latitude]);
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return center;
}
