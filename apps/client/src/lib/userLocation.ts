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
import {
  acceptFix,
  type FixOptions,
  beginPositionRead,
  getLatestFix,
  readRecentPosition,
  type RecentPosition,
} from '@/lib/freshPickup';
import { expoPositionReader } from '@/lib/positionReader';

export const LAST_KNOWN_LOCATION_KEY = 'last_known_location';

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
 * TG-355: record a fresh fix of this read as "where the rider is" (latest fix
 * and cache). False when a read that started later already gave one, so a
 * late or old answer never replaces a newer position in the shared cache.
 */
export function recordFix(readId: number, pos: RecentPosition, opts?: FixOptions): boolean {
  if (!acceptFix(readId, pos, Date.now(), opts)) return false;
  void cacheLocation(pos.location);
  return true;
}

/**
 * TG-355: where the rider is now, or null when only an old fix exists. Uses
 * the recent-position policy (a last known fix up to 2 min old, else a new fix
 * within the GPS timeout, with one try at a precise fix when the first is
 * imprecise). The result is cached only when it is the latest read.
 *
 * Does NOT prompt for permission.
 */
export async function readFreshPosition(): Promise<LatLng | null> {
  const readId = beginPositionRead();
  const pos = await readRecentPosition(expoPositionReader).catch(() => null);
  if (!pos?.fresh) return null;
  // This read only centres the map: it never writes the pickup, so it must
  // not close the pickup to the reads that do (slow first fix, emulator).
  // Its newer position still moves the automatic pickup (followsPickup).
  if (recordFix(readId, pos, { writesPickup: false, followsPickup: true })) return pos.location;
  // A later read answered first: it is the newer position.
  return getLatestFix() ?? pos.location;
}

/**
 * Resolve a position for centering: a fresh one (see readFreshPosition), else
 * the cached one, else the phone's old last known fix (never cached). An old
 * fix never overwrites the cache.
 *
 * Does NOT prompt for permission — callers that need the prompt request it
 * themselves so they control the UX around a denial.
 */
export async function getFreshPosition(
  _accuracy: Location.Accuracy = Location.Accuracy.Balanced,
): Promise<LatLng | null> {
  try {
    const fresh = await readFreshPosition();
    if (fresh) return fresh;
    const cached = await readCachedLocation();
    if (cached) return cached;
    const old = await Location.getLastKnownPositionAsync();
    if (!old) return null;
    const { latitude, longitude } = old.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return { latitude, longitude };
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
