import { describe, it, expect } from 'vitest';
import type { Ride } from '@tricigo/types';
import { periodEarningsStats } from '../periodEarningsStats';
import { tripNetEarnings } from '../tripNetEarnings';

type Trip = Ride & { commission_amount?: number | null; discount_cover_cup?: number | null };

/** Only the fields the stats read; the rest of a Ride does not matter here. */
function trip(fields: Partial<Trip>): Trip {
  return {
    final_fare_cup: null,
    estimated_fare_cup: 0,
    tip_amount: 0,
    actual_duration_s: null,
    estimated_duration_s: 0,
    ...fields,
  } as unknown as Trip;
}

const trips = [
  trip({ final_fare_cup: 5000, commission_amount: 750, tip_amount: 500, actual_duration_s: 1800 }),
  trip({ final_fare_cup: 5000, tip_amount: 0, actual_duration_s: 1800 }),
];

describe('periodEarningsStats (the main figure of the earnings tab)', () => {
  it('counts the tips in the net, like the chart, the goal card and the previous period', () => {
    const stats = periodEarningsStats(trips, 0.15);
    expect(stats.netEarnings).toBe(9000);
    expect(stats.netEarnings).toBe(trips.reduce((sum, t) => sum + tripNetEarnings(t, 0.15), 0));
  });

  it('gives a 0% trend for two identical periods (the previous one is a sum of tripNetEarnings)', () => {
    const stats = periodEarningsStats(trips, 0.15);
    const prevPeriodEarnings = trips.reduce((sum, t) => sum + tripNetEarnings(t, 0.15), 0);
    expect(Math.round(((stats.netEarnings - prevPeriodEarnings) / prevPeriodEarnings) * 100)).toBe(0);
  });

  it('reports tips separately from fares, commission and average per trip', () => {
    expect(periodEarningsStats(trips, 0.15)).toMatchObject({
      totalEarnings: 10000,
      totalCommission: 1500,
      totalTips: 500,
      completedCount: 2,
      avgPerTrip: 5000,
      totalHours: 1,
      ridesPerHour: 2,
    });
  });

  it('adds the discount cover the server paid to the net, as tripNetEarnings does, and reports it (TG-109)', () => {
    const withCover = [
      trip({ final_fare_cup: 1950, commission_amount: 293, tip_amount: 100, discount_cover_cup: 553 }),
      trip({ final_fare_cup: 1000, tip_amount: 0 }),
    ];
    const stats = periodEarningsStats(withCover, 0.15);
    expect(stats.netEarnings).toBe((1950 - 293 + 100 + 553) + (1000 - 150));
    expect(stats.netEarnings).toBe(withCover.reduce((sum, t) => sum + tripNetEarnings(t, 0.15), 0));
    expect(stats.totalDiscountCovers).toBe(553);
    // The breakdown's lines add up to the headline.
    expect(stats.totalEarnings - stats.totalCommission + stats.totalTips + stats.totalDiscountCovers).toBe(stats.netEarnings);
  });

  it('says the covers are unknown when the ledger could not be read for a trip (TG-109)', () => {
    const trip = { final_fare_cup: 800, commission_amount: 120, discount_cover_unknown: true } as never;
    expect(periodEarningsStats([trip], 0.15).coversUnknown).toBe(true);
    expect(periodEarningsStats([{ final_fare_cup: 800, commission_amount: 120, discount_cover_cup: 170 } as never], 0.15).coversUnknown).toBe(false);
  });

  it('is all zeros with no trips', () => {
    expect(periodEarningsStats([], 0.15)).toEqual({
      totalEarnings: 0,
      totalCommission: 0,
      totalTips: 0,
      totalDiscountCovers: 0,
      coversUnknown: false,
      netEarnings: 0,
      completedCount: 0,
      avgPerTrip: 0,
      totalHours: 0,
      ridesPerHour: 0,
    });
  });
});
