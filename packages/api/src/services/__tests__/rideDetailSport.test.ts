import { describe, expect, it } from 'vitest';
import type { RideWithDriver } from '@tricigo/types';
import { mergeRideDetail, withoutVehicle } from '../../rideDetail';

// 00856: "Viene en una moto deportiva" belongs to the vehicle on the card: it stays while that vehicle cannot be read
// again, and goes with it.
describe('the sport moto of the driver card', () => {
  const card = (over: Partial<RideWithDriver> & { detail_unresolved?: string[] } = {}) =>
    ({ id: 'r1', driver_id: 'd1', vehicle_id: 'v1', vehicle_make: 'Honda', vehicle_is_sport: true, ...over }) as unknown as RideWithDriver;

  it('stays with the make while the read fails for a moment', () => {
    const shown = mergeRideDetail(card(), card({ vehicle_make: null, vehicle_is_sport: null, detail_unresolved: ['vehicle'] }));
    expect(shown).toMatchObject({ vehicle_make: 'Honda', vehicle_is_sport: true });
  });

  it('is what the read said when it could be read', () => {
    expect(mergeRideDetail(card(), card({ vehicle_is_sport: false })).vehicle_is_sport).toBe(false);
    // Another driver's moto never takes it from the one before, even unread.
    expect(mergeRideDetail(card(), card({ driver_id: 'd2', vehicle_id: 'v2', vehicle_make: null, vehicle_is_sport: null, detail_unresolved: ['vehicle'] })).vehicle_is_sport).toBeNull();
  });

  it('goes away with the vehicle', () => {
    expect(withoutVehicle(card(), { id: 'r1', driver_id: 'd1', vehicle_id: 'v2' } as never)).toMatchObject({ vehicle_make: null, vehicle_is_sport: null });
    expect(withoutVehicle(card(), { id: 'r1', driver_id: 'd1', vehicle_id: null } as never).vehicle_is_sport).toBeNull();
  });
});
