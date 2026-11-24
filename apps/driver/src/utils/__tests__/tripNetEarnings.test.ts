import { describe, it, expect } from 'vitest';
import type { Ride } from '@tricigo/types';
import { tripNetEarnings, homeEarnings } from '../tripNetEarnings';

type Trip = Ride & { commission_amount?: number | null };

function trip(fields: Partial<Trip>): Trip {
  return { final_fare_cup: null, estimated_fare_cup: 0, tip_amount: 0, ...fields } as Trip;
}

describe('tripNetEarnings (one trip in "Viajes" and the earnings screen)', () => {
  it('adds the whole tip to the fare net of the snapshotted commission', () => {
    // add_tip credits the full amount to the driver's tricicoin and never rewrites final_fare_cup.
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, commission_amount: 300, tip_amount: 150 }), 0.15)).toBe(1850);
  });

  it('treats a missing tip as 0', () => {
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, commission_amount: 300, tip_amount: undefined }), 0.15)).toBe(1700);
  });

  it('falls back to the rate when the trip has no snapshotted commission', () => {
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, commission_amount: null, tip_amount: 100 }), 0.15)).toBe(1800);
  });
});

describe('homeEarnings (the "Hoy" and "Ayer" cards of the home screen)', () => {
  it('adds the tips, whole, to the fares net of the commission rate', () => {
    const rows = [
      { final_fare_cup: 2000, tip_amount: 150 },
      { final_fare_cup: 1000, tip_amount: 0 },
    ];
    expect(homeEarnings(rows, 0.15)).toEqual({ amount: 2550 + 150, trips: 2, gross: 3000 });
  });

  it('treats a missing fare or tip as 0', () => {
    expect(homeEarnings([{ final_fare_cup: null, tip_amount: null }, { final_fare_cup: 1000 }], 0.15)).toEqual({
      amount: 850,
      trips: 2,
      gross: 1000,
    });
  });

  it('is zero with no trips', () => {
    expect(homeEarnings([], 0.15)).toEqual({ amount: 0, trips: 0, gross: 0 });
  });
});
