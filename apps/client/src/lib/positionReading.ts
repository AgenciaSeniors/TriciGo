/**
 * Where the phone is, and how much that says about a pickup the app wrote (TG-355).
 *
 * The home writes the pickup from the last position the phone knew, which can be hours old. That
 * pickup stays as it is until the rider changes it. What the phone measures afterwards is kept
 * apart, here, and only answers one question at the tap on "Solicitar": is the rider still there?
 *
 * Plain functions, so every rule can be tested without a phone.
 */
import { haversineDistance, type GeoPoint } from '@tricigo/utils';

/** Up to this age a position says where the rider is now. Eduardo's to confirm. */
export const POSITION_RECENT_MS = 2 * 60_000;
/** Up to this distance the rider is still at the pickup: about a block and a half. Eduardo's to confirm. */
export const PICKUP_NEAR_M = 150;
/** While a booking is open, twice inside POSITION_RECENT_MS: a rider who waits is not asked. */
export const POSITION_REFRESH_MS = 45_000;

/** Two readings of the phone's clock and the GPS's never match to the millisecond. */
const CLOCK_SLACK_MS = 5_000;

export interface PositionReading extends GeoPoint {
  /** When the phone measured it, on the phone's clock. */
  measuredAt: number;
}

interface PhoneFix {
  coords: { latitude: number; longitude: number; accuracy?: number | null };
  timestamp: number;
}

/**
 * A fix with the moment it was measured, or null when that cannot be known (or the point cannot).
 * One that can be off by more than PICKUP_NEAR_M is no use either: a phone with only its approximate
 * location goes on giving the same point after the rider walked away, as if they were still there.
 *
 * `measuredSince`: the phone measured it after this moment, whatever time the fix carries. A fix can
 * carry the GPS's time while the phone's clock runs an hour ahead, as many do in Cuba: read against
 * the phone's clock, a new position would look an hour old and that rider would be asked every time.
 */
export function positionReading(fix: PhoneFix, now: number, measuredSince?: number): PositionReading | null {
  const { latitude, longitude } = fix.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if ((fix.coords.accuracy ?? 0) > PICKUP_NEAR_M) return null;
  const at = Math.min(fix.timestamp, now);
  if (measuredSince !== undefined) {
    const trusted = fix.timestamp >= measuredSince - CLOCK_SLACK_MS && fix.timestamp <= now + CLOCK_SLACK_MS;
    return { latitude, longitude, measuredAt: trusted ? at : measuredSince };
  }
  // A time still to come is another clock's: the age of this fix is unknown.
  return fix.timestamp <= now + CLOCK_SLACK_MS ? { latitude, longitude, measuredAt: at } : null;
}

/** The newer of the two by when they were measured, not by when they arrived. */
export function newerReading(
  current: PositionReading | null,
  next: PositionReading | null,
  now: number,
): PositionReading | null {
  if (!next) return current;
  if (!current) return next;
  // The phone's clock was moved back: the stored time is ahead of it and would hold back every new one.
  if (current.measuredAt > now + CLOCK_SLACK_MS) return next;
  return next.measuredAt >= current.measuredAt ? next : current;
}

/**
 * Whether the rider has to confirm this pickup on the map before it is requested: the app wrote it
 * and nothing recent says the rider is still there. A pickup the rider chose is never asked about.
 */
export function pickupNeedsConfirmation(
  pickup: { location: GeoPoint; automatic?: true } | null,
  latest: PositionReading | null,
  now: number,
): boolean {
  if (!pickup?.automatic) return false;
  if (!latest || Math.abs(now - latest.measuredAt) > POSITION_RECENT_MS) return true;
  return haversineDistance(pickup.location, latest) > PICKUP_NEAR_M;
}
