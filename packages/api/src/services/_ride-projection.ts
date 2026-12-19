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

/** TG-160 (00783). Readers that need them go through readRideWithGuest. */
export const ARRIVAL_REQUEST_COLUMNS = [
  'gps_override_request_id', 'gps_override_target', 'gps_override_rejection_id', 'gps_override_rejected_at',
] as const;

/**
 * Columns a read asks for only while the server has them: rides.driver_redispatch_at (00753) and
 * rides.search_started_at (00739, when the search of a scheduled ride opened). A read that finds one
 * missing remembers it for the session, so the apps' frequent ride reads do not each fail first.
 */
export const OPTIONAL_RIDE_COLUMNS = [
  'driver_redispatch_at',
  'search_started_at',
  // TG-160 (00783): the arrival request, its leg and the saved refusal.
  ...ARRIVAL_REQUEST_COLUMNS,
] as const;
/** Columns one migration adds together: when the server lacks one, it lacks them all. */
const OPTIONAL_COLUMN_GROUPS: readonly (readonly string[])[] = [ARRIVAL_REQUEST_COLUMNS];
const missingOptionalColumns = new Set<string>();

/** For tests: forget what earlier reads learned about the schema. */
export function resetRideProjectionSchemaCache(): void {
  missingOptionalColumns.clear();
}

/** Reads can use the legacy shape while 00769 is absent. Writes of guest rides never fall back. */
export async function readRideWithGuest<T extends { error: { code?: string; message?: string } | null }>(
  read: (columns: string) => PromiseLike<T>,
): Promise<T> {
  const readWithRedispatch = async (columns: string): Promise<T> => {
    for (;;) {
      const optional = OPTIONAL_RIDE_COLUMNS.filter((column) => !missingOptionalColumns.has(column));
      const result = await read(optional.length > 0 ? `${columns}, ${optional.join(', ')}` : columns);
      const error = result.error;
      const missing = (error?.code === '42703' || error?.code === 'PGRST204')
        ? optional.find((column) => new RegExp(`\\b${column}\\b`).test(error.message ?? ''))
        : undefined;
      if (!missing) return result;
      // That migration is not applied: read again without the column, and never ask for it again.
      const group = OPTIONAL_COLUMN_GROUPS.find((columnGroup) => columnGroup.includes(missing));
      for (const column of group ?? [missing]) missingOptionalColumns.add(column);
    }
  };
  const result = await readWithRedispatch(RIDE_COLUMNS_WITH_GUEST);
  return missingGuestColumn(result.error) ? await readWithRedispatch(RIDE_COLUMNS) : result;
}
