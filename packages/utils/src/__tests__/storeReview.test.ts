import { describe, expect, it } from 'vitest';
import { shouldAskForStoreReview, STORE_REVIEW_MIN_DAYS } from '../storeReview';

const NOW = new Date('2026-11-22T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

describe('shouldAskForStoreReview', () => {
  it('asks after a 4 or 5 star trip when it never asked before', () => {
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, rating: 5, minRating: 4 })).toBe(true);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, rating: 4, minRating: 4 })).toBe(true);
  });

  it('does not ask after a trip rated below the minimum', () => {
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, rating: 3, minRating: 4 })).toBe(false);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, rating: undefined, minRating: 4 })).toBe(false);
  });

  it(`asks at most once every ${STORE_REVIEW_MIN_DAYS} days`, () => {
    expect(STORE_REVIEW_MIN_DAYS).toBe(120);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: daysAgo(119), rating: 5, minRating: 4 })).toBe(false);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: daysAgo(120), rating: 5, minRating: 4 })).toBe(true);
  });

  it('needs the minimum number of completed trips when one is set', () => {
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, completedTrips: 4, minTrips: 5 })).toBe(false);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, completedTrips: 5, minTrips: 5 })).toBe(true);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: null, completedTrips: undefined, minTrips: 5 })).toBe(false);
  });

  it('treats an unreadable stored date as never asked, and a future one as just asked', () => {
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: 'not a date', rating: 5, minRating: 4 })).toBe(true);
    expect(shouldAskForStoreReview({ now: NOW, lastAskedAt: daysAgo(-3), rating: 5, minRating: 4 })).toBe(false);
  });
});
