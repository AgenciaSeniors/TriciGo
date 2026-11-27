// ============================================================
// The plate of the vehicle that serves a ride (shared, Deno)
// ============================================================
// Migration 00707 records it in rides.vehicle_id. Before 00707 the column does
// not exist (the select errors) and the driver's active vehicle is the only
// thing to show. A ride that records no vehicle names none. Callers use the
// service-role client, so RLS does not narrow anything here.
// ============================================================

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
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

function plateOf(data: unknown): string | null {
  return (data as { plate_number?: string | null } | null)?.plate_number ?? null;
}

export async function rideVehiclePlate(
  from: RideVehicleFrom,
  rideId: string,
  driverId: string,
): Promise<string | null> {
  const table = (name: 'rides' | 'vehicles') => from(name) as RideVehicleTable;
  const { data: ride, error } = await table('rides').select('vehicle_id').eq('id', rideId).maybeSingle();
  if (!error) {
    const vehicleId = (ride as { vehicle_id?: string | null } | null)?.vehicle_id ?? null;
    if (!vehicleId) return null;
    const { data } = await table('vehicles').select('plate_number').eq('id', vehicleId).maybeSingle();
    return plateOf(data);
  }
  const { data } = await table('vehicles')
    .select('plate_number')
    .eq('driver_id', driverId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return plateOf(data);
}
