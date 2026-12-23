import { describe, it, expect } from 'vitest';
import type { Ride } from '@tricigo/types';
import { periodEarningsStats } from '../periodEarningsStats';
import { tripNetEarnings } from '../tripNetEarnings';

type Trip = Ride & { commission_amount?: number | null; promo_subsidy_cup?: number | null };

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

  it('counts what TriciGo paid for the discounts, and says when one could not be read', () => {
    const promo = trip({ final_fare_cup: 1500, commission_amount: 225, promo_subsidy_cup: 425 });
    expect(periodEarningsStats([promo], 0.15)).toMatchObject({ netEarnings: 1700, totalSubsidy: 425, subsidyUnread: false });
    expect(periodEarningsStats([promo, { ...promo, promo_subsidy_cup: null }], 0.15))
      .toMatchObject({ netEarnings: 2975, totalSubsidy: 425, subsidyUnread: true });
  });

  it('is all zeros with no trips', () => {
    expect(periodEarningsStats([], 0.15)).toEqual({
      totalEarnings: 0,
      totalCommission: 0,
      totalTips: 0,
      totalSubsidy: 0,
      subsidyUnread: false,
      netEarnings: 0,
      completedCount: 0,
      avgPerTrip: 0,
      totalHours: 0,
      ridesPerHour: 0,
    });
  });
});
