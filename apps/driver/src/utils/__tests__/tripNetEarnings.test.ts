import { describe, it, expect } from 'vitest';
import type { Ride } from '@tricigo/types';
import { tripNetEarnings, homeEarnings } from '../tripNetEarnings';

type Trip = Ride & { commission_amount?: number | null; discount_cover_cup?: number | null };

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

  it("adds what the server paid for the rider's discount (TG-109)", () => {
    // A 2,600 ride with a 650 promo: the rider pays 1,950 (commission 293), and the server pays the
    // driver 2,210 − 1,657 = 553 so the ride leaves what it would have without the discount.
    expect(tripNetEarnings(trip({ final_fare_cup: 1950, commission_amount: 293, discount_cover_cup: 553 }), 0.15)).toBe(2210);
  });
});

describe('homeEarnings (the "Hoy" and "Ayer" cards of the home screen)', () => {
  it('matches Ganancias per-trip rounding instead of rounding the aggregate', () => {
    const rows = Array.from({ length: 3 }, () => trip({ final_fare_cup: 1003, commission_amount: 150 }));
    // Three fares of 1003 minus three commissions of 150 = 2559.
    // The old aggregate calculation rounded 3009 * 0.85 to 2558.
    expect(homeEarnings(rows, 0.15)).toEqual({ amount: 2559, trips: 3, gross: 3009 });
    expect(rows.reduce((sum, row) => sum + tripNetEarnings(row, 0.15), 0)).toBe(2559);
  });

  it('keeps the final snapshot commission when the live rate changes', () => {
    const rows = [
      trip({ final_fare_cup: 1003, commission_amount: 150, tip_amount: 50 }),
      trip({ final_fare_cup: 1003, commission_amount: 0 }),
    ];
    expect(homeEarnings(rows, 0.20)).toEqual({ amount: 1906, trips: 2, gross: 2006 });
  });

  it('rounds the commission per trip for legacy rides without snapshots too', () => {
    const rows = Array.from({ length: 3 }, () => trip({ final_fare_cup: 1003, commission_amount: null }));
    expect(homeEarnings(rows, 0.15)).toEqual({ amount: 2559, trips: 3, gross: 3009 });
  });

  it('uses the same estimated-fare fallback as Ganancias', () => {
    const rows = [trip({ final_fare_cup: null, estimated_fare_cup: 1003, tip_amount: 50 })];
    expect(homeEarnings(rows, 0.15)).toEqual({ amount: 903, trips: 1, gross: 0 });
  });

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

  it("adds the discount covers the server paid, after the commission (TG-109)", () => {
    const rows = [
      { final_fare_cup: 1950, tip_amount: 0, discount_cover_cup: 553 },
      { final_fare_cup: 1000, tip_amount: 0, discount_cover_cup: 0 },
    ];
    // Each trip's commission is rounded on its own, as Ganancias does (TG-97): 293 and 150.
    expect(homeEarnings(rows, 0.15)).toEqual({ amount: (1950 - 293) + (1000 - 150) + 553, trips: 2, gross: 2950 });
  });

  it('is zero with no trips', () => {
    expect(homeEarnings([], 0.15)).toEqual({ amount: 0, trips: 0, gross: 0 });
  });
});
