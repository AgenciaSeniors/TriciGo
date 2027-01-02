/**
 * When to show the store's rating sheet (expo-store-review). Apple and Google also cap how often
 * the sheet appears (Apple: 3 times in 365 days) and may skip it; this only decides whether the
 * app asks at all: after a good moment, and at most once every STORE_REVIEW_MIN_DAYS.
 */
export const STORE_REVIEW_MIN_DAYS = 120;

export interface StoreReviewInput {
  now: Date;
  /** ISO date of the last time this installation asked, or null. */
  lastAskedAt: string | null;
  /** The rating the user just gave a trip, when the trigger is a rating. */
  rating?: number;
  minRating?: number;
  /** Completed trips of the account, when the trigger needs a minimum. */
  completedTrips?: number;
  minTrips?: number;
}

export function shouldAskForStoreReview(input: StoreReviewInput): boolean {
  const { now, lastAskedAt, rating, minRating, completedTrips, minTrips } = input;
  if (minRating !== undefined && (rating === undefined || rating < minRating)) return false;
  if (minTrips !== undefined && (completedTrips === undefined || completedTrips < minTrips)) return false;
  if (lastAskedAt) {
    const last = Date.parse(lastAskedAt);
    // An unreadable date counts as never asked; a date in the future (clock moved) as just asked.
    if (!Number.isNaN(last) && now.getTime() - last < STORE_REVIEW_MIN_DAYS * 86_400_000) return false;
  }
  return true;
}
