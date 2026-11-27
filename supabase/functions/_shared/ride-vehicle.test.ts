import { describe, expect, it } from 'vitest';
import { rideVehiclePlate, type RideVehicleFrom } from './ride-vehicle';

type Answer = { data: unknown; error: { code?: string; message: string } | null };

// A fake client: rides answers the vehicle_id query; vehicles filters an in-memory table by the
// eq() calls it receives.
function client(rideAnswer: Answer, vehicles: { id: string; driver_id: string; is_active: boolean; plate_number: string }[]) {
  const calls: string[] = [];
  const admin: RideVehicleFrom = (table) => {
    const filters: [string, unknown][] = [];
    const builder = {
      select(columns: string) { calls.push(`${table}.select(${columns})`); return builder; },
      eq(column: string, value: unknown) { filters.push([column, value]); calls.push(`${table}.eq(${column})`); return builder; },
      limit() { return builder; },
      async maybeSingle() {
        if (table === 'rides') return rideAnswer;
        const row = vehicles.find((v) => filters.every(([c, x]) => (v as Record<string, unknown>)[c] === x));
        return { data: row ? { plate_number: row.plate_number } : null, error: null };
      },
    };
    return builder;
  };
  return { admin, calls };
}

const RIDE = 'd0000000-0000-4000-8000-000000000003';
const DRIVER = 'b0000000-0000-4000-8000-000000000001';
const TWO_ACTIVE = [
  { id: 'moto', driver_id: DRIVER, is_active: true, plate_number: 'M111111' },
  { id: 'auto', driver_id: DRIVER, is_active: true, plate_number: 'A222222' },
];

describe('rideVehiclePlate', () => {
  it('names the vehicle the ride records, with two active vehicles of the driver', async () => {
    const { admin, calls } = client({ data: { vehicle_id: 'auto' }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBe('A222222');
    expect(calls).toContain('vehicles.eq(id)');
    expect(calls).not.toContain('vehicles.eq(driver_id)');
  });

  it('names no vehicle when the ride records none', async () => {
    const { admin, calls } = client({ data: { vehicle_id: null }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBeNull();
    expect(calls.some((c) => c.startsWith('vehicles.'))).toBe(false);
  });

  it('falls back to the driver active vehicle before 00707 (the column does not exist)', async () => {
    const { admin, calls } = client(
      { data: null, error: { code: '42703', message: 'column rides.vehicle_id does not exist' } },
      [TWO_ACTIVE[0]],
    );
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBe('M111111');
    expect(calls).toContain('vehicles.eq(driver_id)');
  });
});
