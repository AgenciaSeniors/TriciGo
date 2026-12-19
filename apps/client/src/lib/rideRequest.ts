import type { ServiceTypeSlug } from '@tricigo/types';
import type { rideService } from '@tricigo/api';
import {
  allowsGuestRide,
  deliveryAmount,
  deliveryVehicleToSlug,
  guestRideFields,
  isPlaceholderAddress,
  normalizeRecipientPhone,
  trimNotes,
} from '@tricigo/utils';
import type { useRideStore } from '@/stores/ride.store';

type CreateRideParams = Parameters<typeof rideService.createRide>[0];

/**
 * TG-355 round 7: the ride request, built in ONE place.
 *
 * `buildRideRequest` is what confirmRide sends to rideService.createRide. The
 * rider confirms with a tap; at that moment `confirmRequest` keeps the request
 * this state would send, plus what the button shows that the request does not
 * carry (the TriciCoin price, the partner discount and the "Compartir viaje"
 * terms the screen subtracts with). Right before sending, `stillConfirmed`
 * builds the same thing again from the state at that moment and compares the
 * whole value: any difference, in any field, present or added later, means
 * the rider confirms again. No field list to keep in sync.
 */

/** The parts of the booking state a request is built from (the ride store's). */
export type RideRequestState = Pick<
  ReturnType<typeof useRideStore.getState>,
  'draft' | 'fareEstimate' | 'promoResult' | 'partnerDiscount' | 'shareTerms' | 'motoReplacement' | 'guestRidesEnabled'
>;

/** Whether the request rides for someone else, and with whom (the rules confirmRide checks). */
export function guestRideOptions(s: RideRequestState) {
  const d = s.draft;
  const dual = s.guestRidesEnabled;
  const guestRequired = !!s.motoReplacement?.guestRequired;
  const guestOptionsAllowed = allowsGuestRide({
    cargo: d.serviceType === 'mensajeria' || d.serviceType === 'triciclo_cargo',
    scheduled: !!d.scheduledAt,
    shared: d.serviceType === 'triciclo_basico' && d.shareRide,
    corporate: !!d.corporateAccountId,
    paymentMethod: d.paymentMethod,
  });
  const contact = (dual || guestRequired) && guestOptionsAllowed ? (d.guest ?? null) : null;
  return { dual, guestRequired, guestOptionsAllowed, contact };
}

/** The vehicle a ride is for: a delivery goes to the vehicle chosen for it (selectedFareSlug). */
function requestServiceType(d: RideRequestState['draft']): ServiceTypeSlug {
  return d.serviceType === 'mensajeria' && d.delivery.deliveryVehicleType
    ? deliveryVehicleToSlug(d.delivery.deliveryVehicleType)
    : d.serviceType;
}

/**
 * The request confirmRide sends for this state. `addresses` are the endpoint
 * texts after resolving a placeholder (defaults: the draft's). Null without
 * both endpoints.
 */
export function buildRideRequest(
  s: RideRequestState,
  addresses?: { pickup: string; dropoff: string },
): CreateRideParams | null {
  const d = s.draft;
  if (!d.pickup || !d.dropoff) return null;
  const f = s.fareEstimate;
  const promo = s.promoResult;
  const isDelivery = d.serviceType === 'mensajeria';
  const { contact } = guestRideOptions(s);
  const valid = d.waypoints.filter((wp) => wp.location !== null && wp.address !== '');
  return {
    ...guestRideFields(contact),
    service_type: requestServiceType(d),
    ride_mode: isDelivery ? 'cargo' : 'passenger',
    payment_method: d.paymentMethod,
    pickup_latitude: d.pickup.location.latitude,
    pickup_longitude: d.pickup.location.longitude,
    pickup_address: addresses?.pickup ?? d.pickup.address,
    dropoff_latitude: d.dropoff.location.latitude,
    dropoff_longitude: d.dropoff.location.longitude,
    dropoff_address: addresses?.dropoff ?? d.dropoff.address,
    // 00578: notes for the driver at each endpoint.
    pickup_notes: trimNotes(d.pickup.notes),
    dropoff_notes: trimNotes(d.dropoff.notes),
    estimated_fare_cup: f?.estimated_fare_cup,
    estimated_distance_m: f?.estimated_distance_m,
    estimated_duration_s: f?.estimated_duration_s,
    // BUG-fare-audit B1/L2: the estimate's breakdown, so the charge uses the same rates.
    base_fare_cup: f?.base_fare_cup,
    per_km_rate_cup: f?.per_km_rate_cup,
    per_minute_rate_cup: f?.per_minute_rate_cup,
    min_fare_cup: f?.min_fare_cup,
    surge_multiplier: f?.surge_multiplier,
    // 00633: the part of the fare that prices the stops; the server adds it with the stops.
    stops_surcharge_cup: f?.stops_surcharge_cup,
    pricing_rule_id: f?.pricing_rule_id || undefined,
    promo_code_id: promo?.valid ? promo.promotionId : undefined,
    // BUG-068: never a negative discount.
    discount_amount_cup: promo?.valid ? Math.max(0, promo.discountAmount ?? 0) : undefined,
    scheduled_at: d.scheduledAt ? d.scheduledAt.toISOString() : undefined,
    waypoints: valid.length > 0
      ? valid.map((wp, i) => ({
          sort_order: i + 1,
          latitude: wp.location!.latitude,
          longitude: wp.location!.longitude,
          address: wp.address,
        }))
      : undefined,
    corporate_account_id: d.corporateAccountId ?? undefined,
    insurance_selected: d.insuranceSelected,
    insurance_premium_cup: d.insuranceSelected ? (f?.insurance_premium_cup ?? 0) : 0,
    rider_preferences: Object.keys(d.ridePreferences).length > 0 ? d.ridePreferences : undefined,
    // "Compartir viaje", tricycle only: the server (00347) computes the discount;
    // declared_passengers = the seats the rider takes.
    share_ride: d.serviceType === 'triciclo_basico' ? d.shareRide : false,
    declared_passengers: d.shareRide && d.serviceType === 'triciclo_basico' ? d.passengerCount : undefined,
    // Mixed payment: the rider's wallet/cash split (other methods ignore it).
    wallet_ratio: d.paymentMethod === 'mixed' ? d.walletRatio : undefined,
    // TG-117: the package goes with the ride, in one request (00733).
    delivery_details: isDelivery
      ? {
          package_description: d.delivery.packageDescription.trim(),
          recipient_name: d.delivery.recipientName.trim(),
          recipient_phone: normalizeRecipientPhone(d.delivery.recipientPhone),
          estimated_weight_kg: deliveryAmount(d.delivery.estimatedWeightKg, 'weight'),
          special_instructions: d.delivery.specialInstructions || undefined,
          package_category: d.delivery.packageCategory ?? undefined,
          package_length_cm: deliveryAmount(d.delivery.packageLengthCm, 'measure'),
          package_width_cm: deliveryAmount(d.delivery.packageWidthCm, 'measure'),
          package_height_cm: deliveryAmount(d.delivery.packageHeightCm, 'measure'),
          // A bicycle has no seat (TG-4).
          client_accompanies: d.delivery.deliveryVehicleType === 'bicicleta' ? false : d.delivery.clientAccompanies,
          delivery_vehicle_type: d.delivery.deliveryVehicleType ?? undefined,
        }
      : undefined,
  };
}

/**
 * What the button shows that the request does not carry. The server computes
 * the share and partner discounts itself, but the price the rider confirmed
 * was computed with them.
 */
function shownTerms(s: RideRequestState) {
  const shareOn = s.draft.serviceType === 'triciclo_basico' && s.draft.shareRide;
  return {
    fare_trc: s.fareEstimate?.estimated_fare_trc ?? null,
    partner: s.partnerDiscount?.found ? (s.partnerDiscount.discount_cup ?? 0) : null,
    share_terms: shareOn ? (s.shareTerms ?? null) : null,
  };
}

/** JSON with sorted keys: the same value always gives the same text. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

export type RideRequestBuilder = (s: RideRequestState) => object | null;

/** What a tap confirmed: compare it with `stillConfirmed`, never field by field. */
export interface ConfirmedRequest {
  readonly key: string;
  /** False when the pickup text was a placeholder at the tap: resolving it on the same point is no change. */
  readonly withAddress: boolean;
}

function confirmationKey(s: RideRequestState, withAddress: boolean, build: RideRequestBuilder): string {
  const request = build(s) as Record<string, unknown> | null;
  const compared = request && !withAddress ? { ...request, pickup_address: '' } : request;
  return stable({ request: compared, shown: shownTerms(s) });
}

/** Keep, at the tap, the request this state would send and what the button shows. */
export function confirmRequest(s: RideRequestState, build: RideRequestBuilder = buildRideRequest): ConfirmedRequest {
  const pickup = s.draft.pickup;
  const withAddress = !pickup || !isPlaceholderAddress(pickup.address);
  return { key: confirmationKey(s, withAddress, build), withAddress };
}

/** True when this state would still send exactly what the tap confirmed. */
export function stillConfirmed(
  s: RideRequestState,
  confirmed: ConfirmedRequest,
  build: RideRequestBuilder = buildRideRequest,
): boolean {
  return confirmationKey(s, confirmed.withAddress, build) === confirmed.key;
}
