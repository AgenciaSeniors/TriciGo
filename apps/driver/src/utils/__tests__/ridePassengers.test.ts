import { describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { ridePassengers } from '../ridePassengers';

const ride = (fields: Partial<Ride>) => ({ passenger_count: 1, ride_mode: 'passenger', service_type: 'triciclo_basico', ...fields }) as Ride;

describe('ridePassengers (TG-478)', () => {
  it('says how many people travel, only when it is more than one', () => {
    expect(ridePassengers(ride({ passenger_count: 3 }))).toBe(3);
    expect(ridePassengers(ride({}))).toBeNull();
    expect(ridePassengers(ride({ passenger_count: undefined }))).toBeNull();
  });

  it('a number no app sends is not shown', () => {
    expect(ridePassengers(ride({ passenger_count: 2147483647 }))).toBeNull();
    expect(ridePassengers(ride({ passenger_count: 0 }))).toBeNull();
  });

  it('a shared ride from an app that only sent its seats says them', () => {
    expect(ridePassengers(ride({ shared_ride: true, shared_ride_seats_occupied: 2 }))).toBe(2);
    expect(ridePassengers(ride({ shared_ride: true, shared_ride_seats_occupied: null }))).toBeNull();
    // The seats of a ride that is not shared mean nothing.
    expect(ridePassengers(ride({ shared_ride: false, shared_ride_seats_occupied: 2 }))).toBeNull();
  });

  it('a delivery carries no passengers', () => {
    expect(ridePassengers(ride({ passenger_count: 3, ride_mode: 'cargo' }))).toBeNull();
  });
});
