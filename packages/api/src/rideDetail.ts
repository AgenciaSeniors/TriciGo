import type { Ride, RideWithDriver } from '@tricigo/types';

/**
 * TG-170: a group of the driver card that getRideWithDriver could not read because of a transient
 * failure (no network, a timeout, 429 or 5xx): `detail_unresolved`. Client-only: never persisted or
 * sent anywhere. The screens keep the last good fields of that group (mergeRideDetail) and ask again.
 * A denial, an empty answer, a missing RPC or a legitimate null is final.
 */
export type RideDetailGroup = 'driver' | 'profile' | 'vehicle' | 'contact';

const DETAIL_GROUP_FIELDS: Record<RideDetailGroup, readonly (keyof RideWithDriver)[]> = {
  driver: ['driver_user_id', 'driver_rating', 'driver_total_rides'],
  profile: ['driver_name', 'driver_avatar_url'],
  vehicle: ['vehicle_make', 'vehicle_model', 'vehicle_color', 'vehicle_plate', 'vehicle_photo_url', 'vehicle_year'],
  contact: ['driver_phone', 'driver_masked_phone'],
};

/** The groups a driver card still has to read again (empty when it is complete). */
export function unresolvedDetailGroups(card: RideWithDriver | null | undefined): RideDetailGroup[] {
  const groups = (card as { detail_unresolved?: unknown } | null | undefined)?.detail_unresolved;
  return Array.isArray(groups) ? groups.filter((g): g is RideDetailGroup => g in DETAIL_GROUP_FIELDS) : [];
}

/**
 * Which vehicle a ride row means: its vehicle id, 'none' for an explicit null (00713: the ride has
 * no vehicle) or 'legacy-active' when the row has no vehicle_id column (before 00713, the driver's
 * active vehicle). Explicit null and a missing column are different keys.
 */
export function rideVehicleKey(row: Partial<Ride> | null | undefined): string {
  if (!row || !Object.prototype.hasOwnProperty.call(row, 'vehicle_id')) return 'legacy-active';
  return (row as { vehicle_id?: string | null }).vehicle_id ?? 'none';
}

/** The key a driver card belongs to: (ride, driver, vehicle). Fields never merge across keys. */
export function rideDetailKey(row: Partial<Ride> | null | undefined): string {
  return `${row?.id ?? ''}|${row?.driver_id ?? ''}|${rideVehicleKey(row)}`;
}

/**
 * TG-170: put a fresh driver card over the one on screen. Within the same key, a group the fresh
 * read could not reach keeps the last good fields; every resolved group (legitimate nulls
 * included) replaces them. A different key never borrows anything.
 */
export function mergeRideDetail<T extends RideWithDriver>(previous: RideWithDriver | null, fresh: T): T {
  const groups = unresolvedDetailGroups(fresh);
  if (!previous || groups.length === 0 || rideDetailKey(previous) !== rideDetailKey(fresh)) return fresh;
  const merged = { ...fresh } as unknown as Record<string, unknown>;
  for (const group of groups) {
    for (const field of DETAIL_GROUP_FIELDS[group]) {
      if (merged[field] == null && previous[field] != null) merged[field] = previous[field];
    }
  }
  return merged as unknown as T;
}

/** The card after its ride moved to another vehicle with the same driver: no old vehicle field. */
export function withoutVehicle(card: RideWithDriver, ride: Ride): RideWithDriver {
  const vehicleId = (ride as { vehicle_id?: string | null }).vehicle_id ?? null;
  // vehicle_is_sport (00856) is of the ride row and not of the card: the one of the new vehicle comes with it.
  const cleared: Record<string, unknown> = { ...card, vehicle_id: vehicleId, vehicle_is_sport: ride.vehicle_is_sport ?? null };
  for (const field of DETAIL_GROUP_FIELDS.vehicle) cleared[field] = null;
  const others = unresolvedDetailGroups(card).filter((g) => g !== 'vehicle');
  // A new vehicle id still has to be read; an explicit null is final (no legacy lookup).
  const groups = vehicleId ? [...others, 'vehicle' as const] : others;
  if (groups.length > 0) cleared.detail_unresolved = groups;
  else delete cleared.detail_unresolved;
  return cleared as unknown as RideWithDriver;
}
