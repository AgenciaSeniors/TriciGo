// ============================================================
// Recent Addresses Service
// Persists last 10 selected addresses in AsyncStorage
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSamePlace } from '@tricigo/utils';

const STORAGE_KEY = '@tricigo/recent_addresses';
const MAX_ENTRIES = 10;

// Both endpoints are saved without waiting for each other. Keep each full
// read/modify/write together, including repairs triggered by a plain read.
let pending = Promise.resolve();
function inOrder<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

export interface RecentAddress {
  address: string;
  latitude: number;
  longitude: number;
  timestamp: number;
  /** Notes for the driver the rider wrote the last time (00578). Restored
   *  when the place is picked again so they are typed once. */
  notes?: string;
}

/** A row is usable only if its coordinate is real: not null, not NaN, not ±Infinity. */
function isUsable(r: unknown): r is RecentAddress {
  return (
    typeof r === 'object' && r !== null &&
    typeof (r as RecentAddress).address === 'string' &&
    Number.isFinite((r as RecentAddress).latitude) &&
    Number.isFinite((r as RecentAddress).longitude)
  );
}

/**
 * Get all recent addresses (most-recent first). Rows with non-finite
 * coordinates (NaN / null / Infinity) are silently dropped — a bad row would
 * either crash the map on render or freeze it at (0, 0). This also self-heals
 * storage: the sanitised list is written back so the bad row does not persist.
 */
async function readStored(): Promise<RecentAddress[] | null> {
  // A failed read gives us no safe starting point for an overwrite.
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  try {
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean = parsed.filter(isUsable);
    if (clean.length !== parsed.length) {
      // Self-heal: rewrite storage without the poisoned rows.
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(clean)).catch(() => {});
    }
    return clean;
  } catch {
    return [];
  }
}

/**
 * Add an address to the recent list.
 * - Deduplicates by cleaned address and distance (TG-105)
 * - Prepends (most recent first)
 * - Trims to MAX_ENTRIES
 * Returns the updated list.
 */
async function add(
  address: string,
  latitude: number,
  longitude: number,
  notes?: string | null,
): Promise<RecentAddress[]> {
  const current = await readStored();
  if (!current) return [];

  // Unresolved cross-street suggestions can carry NaN coordinates.
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return current;

  const entry: RecentAddress = {
    address,
    latitude,
    longitude,
    timestamp: Date.now(),
    ...(notes ? { notes } : {}),
  };

  const filtered = current.filter(previous => !isSamePlace(previous, entry));
  const updated = [entry, ...filtered].slice(0, MAX_ENTRIES);

  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Silently ignore write failures — not critical
  }

  return updated;
}

/**
 * Clear all recent addresses.
 */
async function clear(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // Silently ignore
  }
}

export const recentAddressService = {
  getAll: () => inOrder(async () => (await readStored()) ?? []),
  add: (...args: Parameters<typeof add>) => inOrder(() => add(...args)),
  clear: () => inOrder(clear),
};
