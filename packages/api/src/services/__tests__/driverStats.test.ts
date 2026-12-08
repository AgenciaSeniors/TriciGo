// TG-97: the rates and the response time the driver's "Cómo vas" cards show.
import { describe, expect, it } from 'vitest';
import { averageOfferResponseSeconds, tripRates } from '../_driver-stats';

describe('tripRates', () => {
  it('counts only the trips the driver finished or canceled himself (QA Triciclo: 4 completed, 1 his)', () => {
    // 3 trips canceled while he had them: 1 by him, 1 by the rider, 1 by an admin.
    // The other two are nobody's fault and stay out of both rates.
    const rates = tripRates({ completed: 4, canceledByDriver: 1 });
    expect(rates.completionRate).toBeCloseTo(0.8, 6);
    expect(rates.cancellationRate).toBeCloseTo(0.2, 6);
  });

  it('adds up to 100 %', () => {
    const rates = tripRates({ completed: 17, canceledByDriver: 3 });
    expect(rates.completionRate + rates.cancellationRate).toBeCloseTo(1, 6);
  });

  it('a driver with no finished trip has 0 % canceled', () => {
    expect(tripRates({ completed: 0, canceledByDriver: 0 })).toEqual({ completionRate: 0, cancellationRate: 0 });
  });
});

describe('averageOfferResponseSeconds', () => {
  const offer = (offeredAt: string, expiresAt: string, respondedAt: string) => ({
    offered_at: offeredAt,
    expires_at: expiresAt,
    responded_at: respondedAt,
  });

  it('measures from the moment the offer reached the driver', () => {
    const avg = averageOfferResponseSeconds(
      [
        offer('2026-12-06T18:00:00Z', '2026-12-06T18:01:00Z', '2026-12-06T18:00:12Z'),
        offer('2026-12-06T19:00:00Z', '2026-12-06T19:01:00Z', '2026-12-06T19:00:30Z'),
      ],
      60,
    );
    expect(avg).toBe(21);
  });

  it('skips a re-armed offer: its offered_at is the first push, minutes before the one he answered', () => {
    const avg = averageOfferResponseSeconds(
      [
        offer('2026-12-06T18:00:00Z', '2026-12-06T18:01:00Z', '2026-12-06T18:00:10Z'),
        // Expired at 20:01, re-armed at 20:04 with a fresh minute, accepted at 20:04:20.
        offer('2026-12-06T20:00:00Z', '2026-12-06T20:05:00Z', '2026-12-06T20:04:20Z'),
      ],
      60,
    );
    expect(avg).toBe(10);
  });

  it('a window a few seconds longer than the TTL still counts (clock rounding)', () => {
    expect(
      averageOfferResponseSeconds([offer('2026-12-06T18:00:00Z', '2026-12-06T18:01:03Z', '2026-12-06T18:00:08Z')], 60),
    ).toBe(8);
  });

  it('is null when nothing can be measured', () => {
    expect(averageOfferResponseSeconds([], 60)).toBeNull();
    expect(
      averageOfferResponseSeconds([offer('2026-12-06T20:00:00Z', '2026-12-06T20:05:00Z', '2026-12-06T20:04:20Z')], 60),
    ).toBeNull();
    expect(averageOfferResponseSeconds([offer('nope', '2026-12-06T20:05:00Z', '2026-12-06T20:04:20Z')], 60)).toBeNull();
  });

  it('never goes below zero', () => {
    expect(
      averageOfferResponseSeconds([offer('2026-12-06T18:00:05Z', '2026-12-06T18:01:05Z', '2026-12-06T18:00:04Z')], 60),
    ).toBe(0);
  });
});
