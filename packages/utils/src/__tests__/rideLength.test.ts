// The 50 km maximum of a ride counts its stops (TG-397, Eduardo's decision of 2026-12-23). Only the
// two ends counted, so two far stops made a ride of more than 200 km, which the driver could not
// finish: tg_rides_validate_actuals refuses that distance.

import { describe, expect, it } from 'vitest';
import { RIDE_CONFIG } from '../ride-config';
import { rideStraightLineM, rideTooFarCause } from '../rideLength';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1375, longitude: -82.3964 };
const VARADERO = { latitude: 23.1557, longitude: -81.2442 };
const GUANABO = { latitude: 23.1716, longitude: -82.1287 };

/** A point that many metres north of the Capitolio, on the sphere haversineDistance uses. */
const north = (m: number) => ({ latitude: CAPITOLIO.latitude + (m / 6_371_000) * (180 / Math.PI), longitude: CAPITOLIO.longitude });

describe('rideTooFarCause', () => {
  it('accepts a normal ride, with and without stops', () => {
    expect(rideTooFarCause([CAPITOLIO, HOTEL_NACIONAL])).toBeNull();
    expect(rideTooFarCause([CAPITOLIO, { latitude: 23.1267, longitude: -82.3497 }, HOTEL_NACIONAL])).toBeNull();
  });

  it('says the ends are too far apart, whatever the stops', () => {
    expect(rideTooFarCause([CAPITOLIO, VARADERO])).toBe('ends');
    expect(rideTooFarCause([CAPITOLIO, HOTEL_NACIONAL, VARADERO])).toBe('ends');
  });

  it('says the stops make it too long', () => {
    expect(rideTooFarCause([CAPITOLIO, VARADERO, HOTEL_NACIONAL])).toBe('stops');
    // To Guanabo and back fits. Twice does not.
    expect(rideStraightLineM([CAPITOLIO, GUANABO, CAPITOLIO])).toBeLessThan(RIDE_CONFIG.MAX_DISTANCE_M);
    expect(rideTooFarCause([CAPITOLIO, GUANABO, CAPITOLIO])).toBeNull();
    expect(rideTooFarCause([CAPITOLIO, GUANABO, CAPITOLIO, GUANABO, HOTEL_NACIONAL])).toBe('stops');
  });

  it('counts every leg, and only passes the limit above it', () => {
    expect(rideStraightLineM([north(0), north(20_000), north(10_000)])).toBeCloseTo(30_000, 0);
    expect(rideTooFarCause([north(0), north(25_900), north(2_000)])).toBeNull(); // 49.8 km
    expect(rideTooFarCause([north(0), north(26_100), north(2_000)])).toBe('stops'); // 50.2 km
  });

  it('says nothing without two points', () => {
    expect(rideTooFarCause([])).toBeNull();
    expect(rideTooFarCause([CAPITOLIO])).toBeNull();
  });

  it('keeps a ride at the limit well under what a trip may report when it ends', () => {
    // The server writes the straight line x 1.3 and refuses more than 200 km.
    expect(RIDE_CONFIG.MAX_DISTANCE_M * 1.3).toBeLessThan(200_000);
  });
});
