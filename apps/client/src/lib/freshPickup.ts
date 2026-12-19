// TG-355: the automatic pickup follows where the rider is now, not where the
// phone was the last time something asked for a fix.
//
// The home tab stays mounted, and Android's last known position has no age
// limit: a phone opened in Santiago could offer a pickup in La Habana from a
// fix 1 h old, and a phone moved to Miramar with the app open kept offering
// the old corner. Everything here is pure (no expo-location import) so it is
// tested without a device; useFreshPickup wires it to the phone.
import { haversineDistance } from '@tricigo/utils';

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface PickupDraft {
  address: string;
  location: LatLng;
}

/** A last known fix younger than this counts as "where the rider is". */
export const RECENT_POSITION_MAX_AGE_MS = 2 * 60_000;
/** How long a fresh fix may take before the booking goes on without it. */
export const FRESH_FIX_TIMEOUT_MS = 8_000;
/**
 * An automatic pickup further than this from the rider's position is worth a
 * question before requesting. 300 m is about three Havana blocks (a block is
 * ~100 m) and ten times a phone's usual outdoor accuracy (~30 m): below it the
 * driver still finds the rider on foot; above it the rider is somewhere else.
 */
export const PICKUP_FAR_THRESHOLD_M = 300;
/** Below this, a new fix is the same spot: no new address lookup. */
export const PICKUP_SAME_SPOT_M = 30;

export interface PositionReader {
  /** The phone's last known fix, if it is no older than `maxAgeMs` (no limit when omitted). */
  lastKnown(maxAgeMs?: number): Promise<LatLng | null>;
  /** A new fix; may throw or hang (the caller bounds it). */
  current(): Promise<LatLng | null>;
  sleep(ms: number): Promise<void>;
}

export interface RecentPosition {
  location: LatLng;
  /** false: only an old last known fix was available (today's fallback). */
  fresh: boolean;
}

function usable(p: LatLng | null | undefined): p is LatLng {
  return !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
    && !(p.latitude === 0 && p.longitude === 0);
}

/**
 * A recent position: the last known fix if it is recent, else a new fix within
 * FRESH_FIX_TIMEOUT_MS, else the last known fix of any age (fresh: false).
 * Never throws: a slow or denied GPS gives null or the old fix.
 */
export async function readRecentPosition(reader: PositionReader): Promise<RecentPosition | null> {
  try {
    const recent = await reader.lastKnown(RECENT_POSITION_MAX_AGE_MS);
    if (usable(recent)) return { location: recent, fresh: true };
  } catch { /* try a new fix */ }
  try {
    const current = await Promise.race([
      reader.current(),
      reader.sleep(FRESH_FIX_TIMEOUT_MS).then(() => null),
    ]);
    if (usable(current)) return { location: current, fresh: true };
  } catch { /* fall back to the old fix */ }
  try {
    const old = await reader.lastKnown();
    if (usable(old)) return { location: old, fresh: false };
  } catch { /* no position at all */ }
  return null;
}

/**
 * The pickup is still the one the app filled in (the rider did not choose it):
 * empty, the "detecting" placeholder, or the prefetched GPS pickup itself.
 */
export function isAutomaticPickup(
  pickup: PickupDraft | null | undefined,
  prefetched: PickupDraft | null | undefined,
  detectingText: string,
): boolean {
  if (!pickup) return true;
  if (pickup.address === detectingText) return true;
  if (!prefetched) return false;
  return pickup.address === prefetched.address
    && haversineDistance(pickup.location, prefetched.location) < 1;
}

/**
 * Metres between an automatic pickup and the rider's latest fix, when it is
 * over PICKUP_FAR_THRESHOLD_M; null when there is nothing to warn about (a
 * pickup the rider chose, no fix, or close enough).
 */
export function farAutomaticPickupMeters(
  pickup: PickupDraft | null | undefined,
  prefetched: PickupDraft | null | undefined,
  detectingText: string,
  latestFix: LatLng | null,
): number | null {
  if (!pickup || !prefetched || !usable(latestFix) || !usable(pickup.location)) return null;
  // Only the pickup the app stored from a fix (the prefetched one). The
  // "detecting" placeholder is a fix being looked up right now, not an old one.
  if (pickup.address === detectingText || !isAutomaticPickup(pickup, prefetched, detectingText)) return null;
  const d = haversineDistance(pickup.location, latestFix);
  return d > PICKUP_FAR_THRESHOLD_M ? d : null;
}

export interface RefreshDeps {
  reader: PositionReader;
  pickup(): PickupDraft | null;
  prefetched(): PickupDraft | null;
  detectingText: string;
  /** false while a ride is live or a paused booking waits: nothing to update. */
  canUpdatePickup(): boolean;
  reverseGeocode(loc: LatLng): Promise<string | null>;
  /** Every position read (map centre, distances, weather, the far-away check). */
  onPosition(pos: RecentPosition): void;
  /** Store the new automatic pickup (prefetched and, when automatic, the draft). */
  fill(address: string, loc: LatLng): void;
}

export type RefreshOutcome = 'updated' | 'same_spot' | 'kept_manual' | 'stale_only' | 'no_position' | 'busy';

/**
 * Reads a recent position and moves an automatic pickup to it. A pickup the
 * rider chose is never touched, and an old fix never replaces anything.
 */
export async function refreshAutomaticPickup(deps: RefreshDeps): Promise<RefreshOutcome> {
  const pos = await readRecentPosition(deps.reader);
  if (!pos) return 'no_position';
  deps.onPosition(pos);
  if (!pos.fresh) return 'stale_only';
  const isAuto = () => isAutomaticPickup(deps.pickup(), deps.prefetched(), deps.detectingText);
  if (!deps.canUpdatePickup() || !isAuto()) return 'kept_manual';
  const prefetched = deps.prefetched();
  const current = deps.pickup();
  const base = current && current.address !== deps.detectingText ? current : prefetched;
  if (base && haversineDistance(base.location, pos.location) < PICKUP_SAME_SPOT_M) return 'same_spot';
  let address: string | null = null;
  try {
    address = await deps.reverseGeocode(pos.location);
  } catch { /* coordinates below */ }
  // The rider may have chosen a pickup while the address was looked up.
  if (!deps.canUpdatePickup() || !isAuto()) return 'kept_manual';
  deps.fill(
    address || `${pos.location.latitude.toFixed(5)}, ${pos.location.longitude.toFixed(5)}`,
    pos.location,
  );
  return 'updated';
}

// The latest fix any screen read, for the far-away check at request time.
let latestFix: LatLng | null = null;
export function rememberLatestFix(loc: LatLng): void { latestFix = loc; }
export function getLatestFix(): LatLng | null { return latestFix; }
export function resetLatestFixForTests(): void { latestFix = null; }
