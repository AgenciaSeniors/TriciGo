/**
 * Where the phone is, and how much that says about a pickup the app wrote (TG-355).
 *
 * The home writes the pickup from the last position the phone knew, which can be hours old. That
 * pickup stays as it is until the rider changes it. What the phone measures afterwards is kept
 * apart, here, and only answers one question at the tap on "Solicitar": is the rider still there?
 *
 * No date is read: the hour of a phone changes, by hand or by the network, and a position measured
 * 59 minutes ago looked new when it went back one. The age is counted with `performance.now()`, the
 * uptime of the phone, from MEASURED_BEFORE_MS before the app asked: nothing older is an answer.
 *
 * Plain functions, so every rule can be tested without a phone.
 */
import { haversineDistance, type GeoPoint } from '@tricigo/utils';

/** Up to this age a position says where the rider is now. */
export const POSITION_RECENT_MS = 2 * 60_000;
/** Up to this distance the rider is still at the pickup: about a block and a half. */
export const PICKUP_NEAR_M = 150;
/**
 * How long before the question the phone can have measured its answer. Android: 3 s at most, with the
 * accuracies the app asks for (expo-location, setMaxUpdateAgeMillis). iOS: what isNewFix accepts, this.
 */
export const MEASURED_BEFORE_MS = 5_000;
/** While a booking is open, twice inside POSITION_RECENT_MS: a rider who waits is not asked. */
export const POSITION_REFRESH_MS = 45_000;

export interface PositionReading extends GeoPoint {
  /** When the app asked for it, on `performance.now()`. The phone measured it up to MEASURED_BEFORE_MS before. */
  askedAt: number;
}

/** Off by PICKUP_NEAR_M at most. A phone that does not say its accuracy is believed. */
export const isPrecise = ({ accuracy }: { accuracy?: number | null }) => (accuracy ?? 0) <= PICKUP_NEAR_M;

/**
 * What the phone answered to the question of `askedAt`, or null when it does not say where the rider is: a point
 * that is not one, or one that can be off by more than PICKUP_NEAR_M (it can still say they moved, `noteHint`). A phone with only its approximate location goes on
 * giving the same point after the rider walked away, as if they were still there.
 */
export function positionReading(
  { coords }: { coords: { latitude: number; longitude: number; accuracy?: number | null } },
  askedAt: number,
): PositionReading | null {
  const { latitude, longitude } = coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return isPrecise(coords) ? { latitude, longitude, askedAt } : null;
}

/** The newer of the two by when they were asked, not by when they arrived. */
export function newerReading(current: PositionReading | null, next: PositionReading | null): PositionReading | null {
  if (!next || !current) return next ?? current;
  return next.askedAt >= current.askedAt ? next : current;
}

/** `now`, on `performance.now()`. It is as old as it can be, and an age that cannot be is not a young one. */
export function isRecentReading(reading: PositionReading | null, now: number): reading is PositionReading {
  if (!reading) return false;
  const sinceAsked = now - reading.askedAt;
  return sinceAsked >= 0 && sinceAsked + MEASURED_BEFORE_MS <= POSITION_RECENT_MS;
}

/**
 * A choice counts only in its booking. Otherwise a recent position must say the rider is still there.
 */
export function pickupNeedsConfirmation(
  pickup: { location: GeoPoint; chosenFor?: number } | null,
  latest: PositionReading | null,
  now: number,
  bookingId: number,
): boolean {
  if (!pickup || (pickup.chosenFor !== undefined && pickup.chosenFor === bookingId)) return false;
  return !isRecentReading(latest, now) || haversineDistance(pickup.location, latest) > PICKUP_NEAR_M;
}
