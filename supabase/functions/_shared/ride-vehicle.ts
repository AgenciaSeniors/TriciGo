// ============================================================
// The plate of the vehicle that serves a ride (shared, Deno)
// ============================================================
// Migration 00713 records it in rides.vehicle_id. Before 00713 the column does
// not exist (the select fails with 42703) and the driver's active vehicle is
// the only thing to show. Any other error gives no plate: in a message about a
// ride, no plate is honest and a wrong one is not. A ride that records no
// vehicle, or whose driver changed since the caller read it, names none.
// Callers use the service-role client, so RLS does not narrow anything here.
// ============================================================

interface QueryError {
  code?: string;
  message: string;
}

interface QueryResult {
  data: unknown;
  error: QueryError | null;
}

interface VehicleFilter {
  eq(column: string, value: unknown): VehicleFilter;
  limit(count: number): VehicleFilter;
  maybeSingle(): PromiseLike<QueryResult>;
}

/** The part of a supabase-js query builder this helper uses. */
export interface RideVehicleTable {
  select(columns: string): VehicleFilter;
}

/**
 * `(table) => admin.from(table)`. It returns unknown so the caller's client is
 * never compared with these types: the supabase-js generics make that check
 * too deep for TypeScript (TS2589).
 */
export type RideVehicleFrom = (table: 'rides' | 'vehicles') => unknown;

/** The error PostgREST gives for rides.vehicle_id before migration 00713. */
export function isMissingVehicleColumn(error: QueryError | null): boolean {
  if (!error) return false;
  if (error.code === '42703') return true;
  return /vehicle_id/.test(error.message) && /does not exist|schema cache/i.test(error.message);
}

function plateOf(data: unknown): string | null {
  return (data as { plate_number?: string | null } | null)?.plate_number ?? null;
}

export async function rideVehiclePlate(
  from: RideVehicleFrom,
  rideId: string,
  driverId: string,
): Promise<string | null> {
  const table = (name: 'rides' | 'vehicles') => from(name) as RideVehicleTable;
  const { data: ride, error } = await table('rides')
    .select('vehicle_id, driver_id')
    .eq('id', rideId)
    .maybeSingle();

  if (error) {
    if (!isMissingVehicleColumn(error)) {
      console.warn('[ride-vehicle] rides.vehicle_id read failed, no plate:', error.code ?? 'no code');
      return null;
    }
    console.warn('[ride-vehicle] rides.vehicle_id does not exist yet (00713): using the driver\'s active vehicle');
    const { data, error: fallbackError } = await table('vehicles')
      .select('plate_number')
      .eq('driver_id', driverId)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    if (fallbackError) console.warn('[ride-vehicle] vehicle read failed:', fallbackError.code ?? 'no code');
    return plateOf(data);
  }

  const row = ride as { vehicle_id?: string | null; driver_id?: string | null } | null;
  // The caller read the driver before this query: if the ride changed drivers in between, the
  // recorded vehicle is the new driver's and must not go next to the old driver's name.
  if (!row?.vehicle_id || row.driver_id !== driverId) return null;
  const { data, error: vehicleError } = await table('vehicles')
    .select('plate_number')
    .eq('id', row.vehicle_id)
    .maybeSingle();
  if (vehicleError) console.warn('[ride-vehicle] vehicle read failed:', vehicleError.code ?? 'no code');
  return plateOf(data);
}
