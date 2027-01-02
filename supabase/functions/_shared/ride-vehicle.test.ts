import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMissingVehicleColumn, rideVehiclePlate, type RideVehicleFrom } from './ride-vehicle';

type Answer = { data: unknown; error: { code?: string; message: string } | null };
type Vehicle = { id: string; driver_id: string; is_active: boolean; plate_number: string };

// A fake client: rides answers the vehicle_id query; vehicles filters an in-memory table by the
// eq() calls it receives.
function client(rideAnswer: Answer, vehicles: Vehicle[]) {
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
const OTHER_DRIVER = 'b0000000-0000-4000-8000-000000000002';
const TWO_ACTIVE: Vehicle[] = [
  { id: 'moto', driver_id: DRIVER, is_active: true, plate_number: 'M111111' },
  { id: 'auto', driver_id: DRIVER, is_active: true, plate_number: 'A222222' },
];
const MISSING_COLUMN = { code: '42703', message: 'column rides.vehicle_id does not exist' };

describe('rideVehiclePlate', () => {
  afterEach(() => vi.restoreAllMocks());

  it('names the vehicle the ride records, with two active vehicles of the driver', async () => {
    const { admin, calls } = client({ data: { vehicle_id: 'auto', driver_id: DRIVER }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBe('A222222');
    expect(calls).toContain('vehicles.eq(id)');
    expect(calls).not.toContain('vehicles.eq(driver_id)');
  });

  it('names no vehicle when the ride records none', async () => {
    const { admin, calls } = client({ data: { vehicle_id: null, driver_id: DRIVER }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBeNull();
    expect(calls.some((c) => c.startsWith('vehicles.'))).toBe(false);
  });

  it('names no vehicle when the ride changed drivers since the caller read it', async () => {
    const { admin, calls } = client({ data: { vehicle_id: 'auto', driver_id: OTHER_DRIVER }, error: null }, TWO_ACTIVE);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBeNull();
    expect(calls.some((c) => c.startsWith('vehicles.'))).toBe(false);
  });

  it('falls back to the driver active vehicle before 00713 (the column does not exist)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { admin, calls } = client({ data: null, error: MISSING_COLUMN }, [
      { id: 'old', driver_id: DRIVER, is_active: false, plate_number: 'X999999' },
      TWO_ACTIVE[0],
    ]);
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBe('M111111');
    expect(calls).toContain('vehicles.eq(driver_id)');
    expect(calls).toContain('vehicles.eq(is_active)');
  });

  it('names no vehicle on any other error, and says so in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { admin, calls } = client(
      { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } },
      TWO_ACTIVE,
    );
    expect(await rideVehiclePlate(admin, RIDE, DRIVER)).toBeNull();
    expect(calls.some((c) => c.startsWith('vehicles.'))).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[ride-vehicle]'), '57014');
  });
});

describe('isMissingVehicleColumn', () => {
  it('recognizes the error of a select before 00713', () => {
    expect(isMissingVehicleColumn(MISSING_COLUMN)).toBe(true);
    expect(isMissingVehicleColumn({ message: "Could not find the 'vehicle_id' column of 'rides' in the schema cache" })).toBe(true);
  });

  it('does not take other errors for it', () => {
    expect(isMissingVehicleColumn(null)).toBe(false);
    expect(isMissingVehicleColumn({ code: '57014', message: 'canceling statement due to statement timeout' })).toBe(false);
    expect(isMissingVehicleColumn({ code: '42501', message: 'permission denied for table rides' })).toBe(false);
  });
});
