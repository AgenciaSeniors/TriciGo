/**
 * Copy for a delivery (QA R9-05).
 *
 * A delivery is a ride with `ride_mode = 'cargo'`. Its sender is usually not in the car, so
 * the trip copy ("Llegaste a tu destino", "¡Disfruta el trayecto!", "Viaje completado") is
 * wrong for them. Each caller keeps its `ride.*` key and asks rideCopyKey for the variant;
 * a key with no variant falls back to the ride copy ("Conductor asignado" is true for both).
 *
 * The variants apply to every delivery, also when the sender rides along ("Acompaño el
 * envío"): "Tu paquete va en camino" is true either way, and picking the copy then needs
 * only the ride, not its delivery_details row.
 */

export const DELIVERY_COPY_VARIANTS = {
  'ride.in_progress': 'delivery_trip.in_progress',
  'ride.status_in_progress': 'delivery_trip.status_in_progress',
  'ride.trip_progress_arrival': 'delivery_trip.trip_progress_arrival',
  'ride.approaching_destination_title': 'delivery_trip.approaching_destination_title',
  'ride.approaching_destination_body': 'delivery_trip.approaching_destination_body',
  'ride.approaching_destination_banner_body': 'delivery_trip.approaching_destination_banner_body',
  'ride.arrived_at_destination_title': 'delivery_trip.arrived_at_destination_title',
  'ride.arrived_at_destination_body': 'delivery_trip.arrived_at_destination_body',
  'ride.status_arrived_at_destination': 'delivery_trip.status_arrived_at_destination',
  'ride.trip_started_notif': 'delivery_trip.trip_started_notif',
  'ride.trip_started_body': 'delivery_trip.trip_started_body',
  'ride.trip_completed_notif': 'delivery_trip.trip_completed_notif',
  'ride.completed': 'delivery_trip.completed',
  'ride.rate_driver_named': 'delivery_trip.rate_driver_named',
  'ride.rate_driver': 'delivery_trip.rate_driver',
  'ride.rate_reminder_title': 'delivery_trip.rate_reminder_title',
  'ride.rate_reminder_body': 'delivery_trip.rate_reminder_body',
  // TG-107: the searching screen and the active ride cancel an envío, not a viaje.
  'ride.cancel_ride': 'delivery_trip.cancel_delivery',
  'ride.share_trip': 'delivery_trip.share_trip',
} as const;

/** Delivery-only copy, with no ride counterpart: the proof of delivery and Mis viajes. */
export const DELIVERY_PROOF_KEYS = [
  'delivery_trip.proof_title',
  'delivery_trip.delivered_to',
  'delivery_trip.code_confirmed_at',
  'delivery_trip.photo_label',
  'delivery_trip.list_label',
  'delivery_trip.list_delivered',
] as const;

type RideCopyKeyWithVariant = keyof typeof DELIVERY_COPY_VARIANTS;

export function isDeliveryRide(ride: { ride_mode?: string | null } | null | undefined): boolean {
  return ride?.ride_mode === 'cargo';
}

/** `key`, or its delivery variant when `isDelivery` and one exists. */
export function rideCopyKey(key: string, isDelivery: boolean): string {
  if (!isDelivery) return key;
  // Own keys only: a plain lookup would return Object.prototype members ('__proto__', 'toString').
  if (!Object.prototype.hasOwnProperty.call(DELIVERY_COPY_VARIANTS, key)) return key;
  return DELIVERY_COPY_VARIANTS[key as RideCopyKeyWithVariant];
}

/**
 * Whether the end of the ride celebrates the user's first ride (bigger tick, "¡Tu primer viaje
 * con TriciGo!", the invite link). A delivery is not a ride, so it never does (cross-review R1-01).
 */
export function celebratesFirstRide(isDelivery: boolean, isFirstRide: boolean): boolean {
  return isFirstRide && !isDelivery;
}

/** Title of the end-of-ride screen, before rating. */
export function completionTitleKey(isDelivery: boolean, isFirstRide: boolean): string {
  if (celebratesFirstRide(isDelivery, isFirstRide)) return 'ride.first_ride_title';
  return rideCopyKey('ride.completed', isDelivery);
}

/** Title of the end-of-ride screen, after rating. */
export function ratedTitleKey(isDelivery: boolean, isFirstRide: boolean): string {
  return celebratesFirstRide(isDelivery, isFirstRide) ? 'ride.first_ride_title' : 'ride.review_thanks';
}
