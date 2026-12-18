import type { Ride } from '@tricigo/types';

export type ProjectedRide = Omit<Ride, 'pickup_location' | 'dropoff_location'> & Record<string, unknown> & {
  pickup_lat: number | null;
  pickup_lng: number | null;
  dropoff_lat: number | null;
  dropoff_lng: number | null;
};

// Contact fields are write-only on rides. Read them through the caller-scoped RPCs.
export const RIDE_COLUMNS = [
  'id, customer_id, driver_id, vehicle_id, service_type, status, payment_method',
  'pickup_location, dropoff_location, pickup_lat, pickup_lng, pickup_address, pickup_notes, dropoff_lat, dropoff_lng, dropoff_address, dropoff_notes',
  'estimated_fare_cup, estimated_distance_m, estimated_duration_s, fare_raise_pct, fare_raise_cup, fare_raised_at',
  'final_fare_cup, actual_distance_m, actual_duration_s, scheduled_at, is_scheduled, scheduled_notified',
  'accepted_at, driver_arrived_at, pickup_at, arrived_at_destination_at, completed_at, canceled_at, canceled_by',
  'cancellation_reason, cancellation_reason_code, cancellation_fee_cup, cancellation_fee_trc',
  'share_token, share_token_expires_at, promo_code_id, discount_amount_cup, shared_ride, shared_ride_seats_occupied, shared_ride_discount_cup',
  'surge_multiplier, tip_amount, exchange_rate_usd_cup, estimated_fare_trc, final_fare_trc',
  'driver_custom_rate_cup, quota_deduction_amount, payment_status, payment_intent_id, created_at, updated_at, version',
  'city_id, dispatch_round, last_dispatched_at, searching_seen_at, corporate_account_id, next_ride_id, is_chained, is_split, insurance_selected, insurance_premium_cup, rider_preferences',
  'passenger_count, wait_time_minutes, wait_time_charge_cup, ride_mode, wallet_ratio, wallet_amount_cup, cash_amount_cup',
  'driver_gps_status, gps_override_requested_at, gps_override_confirmed_at, gps_check_distance_m',
  'finish_requested_at, finish_confirmed_at, finish_rejected_at, finished_via, excess_distance_uncharged_m, excess_distance_reason, completed_far_from_pin',
].join(', ');

export const RIDE_COLUMNS_WITH_GUEST = RIDE_COLUMNS + ', requester_rides_along';

export function missingGuestColumn(error: { code?: string; message?: string } | null): boolean {
  return (error?.code === '42703' || error?.code === 'PGRST204')
    && /requester_rides_along|passenger_(name|phone)/.test(error.message ?? '');
}

/** True once a read found no rides.driver_redispatch_at (00753 not applied); lasts for the session. */
let redispatchColumnMissing = false;
/** True once a read found no rides.search_started_at (00739 not applied); lasts for the session. */
let searchStartColumnMissing = false;

/**
 * Columns a ride read asks for only while the server has them: driver_redispatch_at (00753) and
 * search_started_at (00739, when the search of a scheduled ride opened; the rider's searching
 * screen counts from it). A fixed list would fail every ride read before its migration is applied.
 */
export const OPTIONAL_RIDE_COLUMNS = ['driver_redispatch_at', 'search_started_at'] as const;
type OptionalRideColumn = (typeof OPTIONAL_RIDE_COLUMNS)[number];

/** For tests: forget what earlier reads learned about the schema. */
export function resetRideProjectionSchemaCache(): void {
  redispatchColumnMissing = false;
  searchStartColumnMissing = false;
}

function missingOptionalColumn(error: { code?: string; message?: string } | null): OptionalRideColumn | null {
  if (error?.code !== '42703' && error?.code !== 'PGRST204') return null;
  return OPTIONAL_RIDE_COLUMNS.find((column) => (error.message ?? '').includes(column)) ?? null;
}

/** Reads can use the legacy shape while 00769 is absent. Writes of guest rides never fall back. */
export async function readRideWithGuest<T extends { error: { code?: string; message?: string } | null }>(
  read: (columns: string) => PromiseLike<T>,
): Promise<T> {
  const readWithOptional = async (columns: string): Promise<T> => {
    for (;;) {
      const extra = OPTIONAL_RIDE_COLUMNS.filter((column) =>
        column === 'driver_redispatch_at' ? !redispatchColumnMissing : !searchStartColumnMissing);
      const result = await read(extra.length > 0 ? `${columns}, ${extra.join(', ')}` : columns);
      const missing = missingOptionalColumn(result.error);
      if (!missing || !extra.includes(missing)) return result;
      // Its migration is not applied: remember it, so the apps' frequent ride reads do not each fail first.
      if (missing === 'driver_redispatch_at') redispatchColumnMissing = true;
      else searchStartColumnMissing = true;
    }
  };
  const result = await readWithOptional(RIDE_COLUMNS_WITH_GUEST);
  return missingGuestColumn(result.error) ? await readWithOptional(RIDE_COLUMNS) : result;
}
