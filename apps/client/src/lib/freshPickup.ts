// TG-355: the automatic pickup follows where the rider is now, not where the
// phone was the last time something asked for a fix.
//
// The home tab stays mounted, and Android's last known position has no age
// limit: a phone opened in Santiago could offer a pickup in La Habana from a
// fix 1 h old, and a phone moved to Miramar with the app open kept offering
// the old corner. Everything here is pure (no expo-location import) so it is
// tested without a device; lib/autoPickup and the hooks wire it to the phone.
//
// One owner for every position read and every automatic pickup write:
//  - each read takes a number from one counter for the whole app
//    (beginPositionRead), whatever screen starts it;
//  - a fix (acceptFix) is taken only from a read that started no earlier than
//    the last one taken, so an older read that answers late never replaces a
//    newer one. The number of the read whose fix was taken last is the
//    position version: "where the rider is" is that fix and nothing else;
//  - an automatic pickup write (claimAutoPickupWrite) is allowed only for the
//    latest position: from the read that owns the position version, or with
//    a point on the same spot as the latest fix (a slow first fix that lost
//    the fix to a map read still fills an empty pickup with the same point).
//    A point the latest fix superseded is never written; the automatic
//    writers then follow the latest fix instead (lib/autoPickup);
//  - a fix accepted by a read that writes the pickup also closes the pickup
//    to every older read, whether or not it then writes one;
//  - the distance check and the request read only the latest fix
//    (getLatestFix), never the answer of a read that lost;
//  - a newer read never waits for an older one, so a return to the app while
//    another read runs is never dropped;
//  - whether the pickup is automatic is a flag on the pickup itself (`auto`),
//    set only by the automatic writers; any choice of the rider (a search, a
//    pin confirmed even without moving it, a note) leaves the pickup without it.
import { haversineDistance } from '@tricigo/utils';

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** A position with its accuracy in metres (null when the phone does not say). */
export interface Fix extends LatLng {
  accuracy?: number | null;
  /** When the phone took the fix (ms since epoch); null when it does not say. */
  timestamp?: number | null;
}

export interface PickupDraft {
  address: string;
  location: LatLng;
  notes?: string;
  /** true only when the app filled it in; the rider's choices never carry it. */
  auto?: boolean;
}

/** A last known fix younger than this counts as "where the rider is". */
export const RECENT_POSITION_MAX_AGE_MS = 2 * 60_000;
/** At request time the pickup is checked against a position no older than this. */
export const REQUEST_POSITION_MAX_AGE_MS = 30_000;
/** How long a fresh fix may take before the booking goes on without it. */
export const FRESH_FIX_TIMEOUT_MS = 8_000;
/** A fix less precise than this is worth one bounded try at a better one (as before TG-355). */
export const IMPRECISE_FIX_M = 100;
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
  lastKnown(maxAgeMs?: number): Promise<Fix | null>;
  /** A new fix; may throw or hang (the caller bounds it). */
  current(): Promise<Fix | null>;
  /** A new high-accuracy fix; may throw or hang (the caller bounds it). */
  precise?(): Promise<Fix | null>;
  sleep(ms: number): Promise<void>;
}

export interface RecentPosition {
  location: LatLng;
  accuracy?: number | null;
  /** false: only an old last known fix was available (today's fallback). */
  fresh: boolean;
  /**
   * When the phone took the fix (ms since epoch). Kept as it is: reading or
   * accepting a known position never makes it younger. Absent: taken now.
   */
  at?: number;
}

function usable(p: LatLng | null | undefined): p is LatLng {
  return !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
    && !(p.latitude === 0 && p.longitude === 0);
}

const accuracyOf = (f: Fix) => (Number.isFinite(f.accuracy) ? (f.accuracy as number) : Infinity);
const toPos = (f: Fix, fresh: boolean): RecentPosition => ({
  location: { latitude: f.latitude, longitude: f.longitude },
  accuracy: f.accuracy ?? null,
  fresh,
  ...(Number.isFinite(f.timestamp) ? { at: f.timestamp as number } : {}),
});

async function bounded(read: (() => Promise<Fix | null>) | undefined, reader: PositionReader): Promise<Fix | null> {
  if (!read) return null;
  try {
    const fix = await Promise.race([read(), reader.sleep(FRESH_FIX_TIMEOUT_MS).then(() => null)]);
    return usable(fix) ? fix : null;
  } catch {
    return null;
  }
}

/**
 * A recent position: the last known fix if it is recent, else a new fix within
 * FRESH_FIX_TIMEOUT_MS, else the last known fix of any age (fresh: false).
 * A recent fix less precise than IMPRECISE_FIX_M gets one bounded try at a
 * high-accuracy fix, which wins when it is more precise.
 * Never throws: a slow or denied GPS gives null or the old fix.
 */
export async function readRecentPosition(
  reader: PositionReader,
  maxAgeMs: number = RECENT_POSITION_MAX_AGE_MS,
): Promise<RecentPosition | null> {
  let best: Fix | null = null;
  try {
    const recent = await reader.lastKnown(maxAgeMs);
    if (usable(recent)) best = recent;
  } catch { /* try a new fix */ }
  if (!best) best = await bounded(() => reader.current(), reader);
  if (best && accuracyOf(best) > IMPRECISE_FIX_M) {
    const better = await bounded(reader.precise && (() => reader.precise!()), reader);
    if (better && accuracyOf(better) < accuracyOf(best)) best = better;
  }
  if (best) return toPos(best, true);
  try {
    const old = await reader.lastKnown();
    if (usable(old)) return toPos(old, false);
  } catch { /* no position at all */ }
  return null;
}

// ── The owner ─────────────────────────────────────────────────────────────

let readCounter = 0;
let lastFixRead = 0;
let lastPickupRead = 0;
let latestFix: { location: LatLng; accuracy: number | null; at: number } | null = null;

/** Every position read takes a number first; a later read gets a larger one. */
export function beginPositionRead(): number {
  readCounter += 1;
  return readCounter;
}

export interface FixOptions {
  /** false for a read that never writes the pickup (map centre, request check). */
  writesPickup?: boolean;
  /**
   * true for a read that writes no pickup itself but whose newer position the
   * automatic pickup must still follow (map centre, search origin): once kept,
   * the follower moves the automatic pickup there, as a GPS read would.
   */
  followsPickup?: boolean;
}

let follower: (() => void) | null = null;

/** lib/autoPickup registers how the automatic pickup follows the latest fix. */
export function setLatestFixFollower(fn: (() => void) | null): void {
  follower = fn;
}

/**
 * Keep a fresh fix as "where the rider is", unless a read that started later
 * already gave one. Returns whether it was kept (callers cache it only then).
 */
export function acceptFix(
  readId: number,
  pos: RecentPosition,
  now: number = Date.now(),
  opts: FixOptions = {},
): boolean {
  if (!pos.fresh || !usable(pos.location) || readId < lastFixRead) return false;
  lastFixRead = readId;
  // A newer accepted position of a pickup read is where the rider is now, even
  // when this read then writes nothing (same spot, a pickup the rider chose):
  // an older read still waiting for its address must not write its own point
  // afterwards. A read that never writes the pickup leaves it open.
  if (opts.writesPickup !== false && readId > lastPickupRead) lastPickupRead = readId;
  // The fix is as old as the phone says, never younger than now (R1): a
  // last known fix 110 s old is not a 30 s position because it was read now.
  const at = Number.isFinite(pos.at) ? Math.min(pos.at as number, now) : now;
  latestFix = { location: pos.location, accuracy: pos.accuracy ?? null, at };
  // A newer position the pickup reads did not take (B2): the automatic pickup
  // follows it now, even when the last pickup read already ended (same spot).
  if (opts.followsPickup) follower?.();
  return true;
}

/** The latest fresh fix, when it is no older than `maxAgeMs`. */
export function getLatestFix(maxAgeMs: number = Infinity, now: number = Date.now()): LatLng | null {
  if (!latestFix || now - latestFix.at > maxAgeMs) return null;
  return latestFix.location;
}

/** The latest fix with its version (the number of the read it came from). */
export function getLatestFixVersion(): { version: number; location: LatLng } | null {
  return latestFix ? { version: lastFixRead, location: latestFix.location } : null;
}

/**
 * Whether this read may still write the automatic pickup at `point`: no later
 * read wrote it, and the point is the latest position (this read owns the
 * position version, or the point is on the same spot as the latest fix).
 * Without a point, only the read that owns the position version may write.
 */
export function canWriteAutoPickup(readId: number, point?: LatLng | null): boolean {
  if (readId < lastPickupRead) return false;
  if (readId >= lastFixRead || !latestFix) return true;
  return !!point && usable(point) && haversineDistance(point, latestFix.location) < PICKUP_SAME_SPOT_M;
}

/** Take the automatic pickup for this read at `point`; false when it is not the latest. */
export function claimAutoPickupWrite(readId: number, point?: LatLng | null): boolean {
  if (!canWriteAutoPickup(readId, point)) return false;
  if (readId > lastPickupRead) lastPickupRead = readId;
  return true;
}

let followedVersion = 0;

/** The follower of the latest fix takes this version once; false when it already did. */
export function claimFollow(version: number): boolean {
  if (version <= followedVersion) return false;
  followedVersion = version;
  return true;
}

export function resetPositionOwnerForTests(): void {
  readCounter = 0;
  // The follower (lib/autoPickup) is wiring, not state: it stays registered.
  followedVersion = 0;
  lastFixRead = 0;
  lastPickupRead = 0;
  latestFix = null;
}

/** Back-compat for tests: a fix taken now, as the latest read. */
export function rememberLatestFix(loc: LatLng): void {
  acceptFix(beginPositionRead(), { location: loc, fresh: true });
}
export const resetLatestFixForTests = resetPositionOwnerForTests;

// ── Pickup rules ──────────────────────────────────────────────────────────

/** The pickup is still the one the app filled in: empty, or written by an automatic writer. */
export function isAutomaticPickup(pickup: PickupDraft | null | undefined): boolean {
  return !pickup || pickup.auto === true;
}

/**
 * Metres between an automatic pickup and the rider's position, when it is
 * over PICKUP_FAR_THRESHOLD_M; null when there is nothing to warn about (a
 * pickup the rider chose, no position, or close enough).
 */
export function farAutomaticPickupMeters(
  pickup: PickupDraft | null | undefined,
  detectingText: string,
  rider: LatLng | null,
): number | null {
  if (!pickup || !usable(rider) || !usable(pickup.location)) return null;
  if (!pickup.auto || pickup.address === detectingText) return null;
  const d = haversineDistance(pickup.location, rider);
  return d > PICKUP_FAR_THRESHOLD_M ? d : null;
}

/**
 * What the rider was shown: pickup text and point, and the priced trip.
 * `withAddress: false` leaves the text out, for a pickup confirmed while its
 * label was still a placeholder: the address resolving on the same point is
 * not a change.
 */
export function pickupIdentity(
  pickup: PickupDraft | null | undefined,
  trip: string,
  /** The price as shown: a fare, or a string with every part of it. */
  fare: number | string | null | undefined,
  opts: { withAddress?: boolean } = {},
): string {
  if (!pickup) return `none|${trip}|${fare ?? ''}`;
  const address = opts.withAddress === false ? '' : pickup.address;
  return `${address}|${pickup.location.latitude}|${pickup.location.longitude}|${trip}|${fare ?? ''}`;
}

export interface RefreshDeps {
  reader: PositionReader;
  pickup(): PickupDraft | null;
  detectingText: string;
  /** false while a ride is live or a paused booking waits: nothing to update. */
  canUpdatePickup(): boolean;
  reverseGeocode(loc: LatLng): Promise<string | null>;
  /** A position read by this refresh; return false when a later read already gave one. */
  onPosition(pos: RecentPosition): boolean;
  /** Store the new automatic pickup; return false when a later read took it. */
  fill(address: string, loc: LatLng): boolean;
  /** Whether this refresh may still write `point` (it is the latest position, no later read wrote). */
  stillLatest(point: LatLng): boolean;
}

export type RefreshOutcome = 'updated' | 'same_spot' | 'kept_manual' | 'stale_only' | 'no_position' | 'superseded';

/**
 * Reads a recent position and moves an automatic pickup to it. A pickup the
 * rider chose is never touched, an old fix never replaces anything, and a
 * read that a later one overtook writes nothing.
 */
export async function refreshAutomaticPickup(deps: RefreshDeps): Promise<RefreshOutcome> {
  const pos = await readRecentPosition(deps.reader);
  if (!pos) return 'no_position';
  if (!pos.fresh) return 'stale_only';
  // The fix may lose to a newer read that writes no pickup (map centre): the
  // pickup stays this read's to fill while no newer pickup read took it.
  if (!deps.onPosition(pos) && !deps.stillLatest(pos.location)) return 'superseded';
  const isAuto = () => isAutomaticPickup(deps.pickup());
  if (!deps.canUpdatePickup() || !isAuto()) return 'kept_manual';
  const current = deps.pickup();
  if (current && current.address !== deps.detectingText
    && haversineDistance(current.location, pos.location) < PICKUP_SAME_SPOT_M) return 'same_spot';
  let address: string | null = null;
  try {
    address = await deps.reverseGeocode(pos.location);
  } catch { /* coordinates below */ }
  if (!deps.stillLatest(pos.location)) return 'superseded';
  // The rider may have chosen a pickup while the address was looked up.
  if (!deps.canUpdatePickup() || !isAuto()) return 'kept_manual';
  const ok = deps.fill(
    address || `${pos.location.latitude.toFixed(5)}, ${pos.location.longitude.toFixed(5)}`,
    pos.location,
  );
  return ok ? 'updated' : 'superseded';
}
