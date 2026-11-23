import { describe, it, expect } from 'vitest';
import type { Ride } from '@tricigo/types';
import { tripNetEarnings } from '../tripNetEarnings';

type Trip = Ride & { commission_amount?: number | null };

/** Only the fields tripNetEarnings reads; the rest of a Ride does not matter here. */
function trip(fields: Partial<Trip>): Trip {
  return {
    final_fare_cup: null,
    estimated_fare_cup: 0,
    tip_amount: 0,
    ...fields,
  } as unknown as Trip;
}

describe('tripNetEarnings (what the driver takes home from one trip)', () => {
  it('adds the whole tip to the fare after commission', () => {
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, commission_amount: 300, tip_amount: 150 }), 0.15)).toBe(1850);
  });

  it('adds the tip when the commission comes from the live rate (no snapshot)', () => {
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, tip_amount: 150 }), 0.15)).toBe(1850);
  });

  it('prefers the snapshotted commission over the live rate', () => {
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, commission_amount: 200, tip_amount: 0 }), 0.15)).toBe(1800);
  });

  it('counts a missing tip as 0', () => {
    expect(tripNetEarnings(trip({ final_fare_cup: 2000, tip_amount: undefined }), 0.15)).toBe(1700);
  });
});
