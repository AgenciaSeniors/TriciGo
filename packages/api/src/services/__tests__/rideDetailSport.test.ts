import { describe, expect, it } from 'vitest';
import type { RideWithDriver } from '@tricigo/types';
import { mergeRideDetail, withoutVehicle } from '../../rideDetail';

// 00856: "Viene en una moto deportiva" is of the ride row, written when the driver got the ride: the card shows the one
// of the row it was read with, whatever happens to the vehicle, and never the one of another assignment.
describe('the sport moto of the driver card', () => {
  const card = (over: Partial<RideWithDriver> & { detail_unresolved?: string[] } = {}) =>
    ({ id: 'r1', driver_id: 'd1', vehicle_id: 'v1', vehicle_make: 'Honda', vehicle_is_sport: true, ...over }) as unknown as RideWithDriver;

  it('is known while the vehicle cannot be read for a moment', () => {
    const shown = mergeRideDetail(card(), card({ vehicle_make: null, detail_unresolved: ['vehicle'] }));
    expect(shown).toMatchObject({ vehicle_make: 'Honda', vehicle_is_sport: true });
  });

  it('is the one of the row that was read', () => {
    expect(mergeRideDetail(card(), card({ vehicle_is_sport: false })).vehicle_is_sport).toBe(false);
    // Another driver's moto never takes it from the one before, even unread.
    expect(mergeRideDetail(card(), card({ driver_id: 'd2', vehicle_id: 'v2', vehicle_make: null, vehicle_is_sport: null, detail_unresolved: ['vehicle'] })).vehicle_is_sport).toBeNull();
  });

  it('is the one of the new vehicle when the ride moves to it', () => {
    expect(withoutVehicle(card(), { id: 'r1', driver_id: 'd1', vehicle_id: 'v2', vehicle_is_sport: false } as never)).toMatchObject({ vehicle_make: null, vehicle_is_sport: false });
    expect(withoutVehicle(card({ vehicle_is_sport: false }), { id: 'r1', driver_id: 'd1', vehicle_id: 'v2', vehicle_is_sport: true } as never).vehicle_is_sport).toBe(true);
    expect(withoutVehicle(card(), { id: 'r1', driver_id: 'd1', vehicle_id: null } as never).vehicle_is_sport).toBeNull();
  });
});
