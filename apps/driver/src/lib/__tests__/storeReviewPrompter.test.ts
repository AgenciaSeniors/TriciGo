import { describe, expect, it, vi } from 'vitest';
import { createStoreReviewPrompter, STORE_REVIEW_KEY, type StoreReviewDeps } from '../storeReviewPrompter';

const NOW = new Date('2026-11-22T12:00:00Z');

function deps(
  over: { stored?: string | null; available?: boolean; hasAction?: boolean; requestFails?: boolean; moduleMissing?: boolean } = {},
) {
  const store = new Map<string, string>();
  if (over.stored) store.set(STORE_REVIEW_KEY, over.stored);
  const requestReview = vi.fn(async () => {
    if (over.requestFails) throw new Error('native module missing');
  });
  const d: StoreReviewDeps = {
    storage: {
      getItem: async (k) => store.get(k) ?? null,
      setItem: async (k, v) => void store.set(k, v),
    },
    loadStoreReview: () => {
      if (over.moduleMissing) throw new Error("Cannot find native module 'ExpoStoreReview'");
      return {
        isAvailableAsync: async () => over.available ?? true,
        hasAction: async () => over.hasAction ?? true,
        requestReview,
      };
    },
    now: () => NOW,
  };
  return { d, store, requestReview };
}

describe('createStoreReviewPrompter', () => {
  it('asks after a 5 star trip and remembers when', async () => {
    const { d, store, requestReview } = deps();
    expect(await createStoreReviewPrompter(d)({ rating: 5, minRating: 4 })).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(store.get(STORE_REVIEW_KEY)).toBe(NOW.toISOString());
  });

  it('does not ask twice within 120 days', async () => {
    const { d, requestReview } = deps({ stored: '2026-10-01T00:00:00Z' });
    expect(await createStoreReviewPrompter(d)({ rating: 5, minRating: 4 })).toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('does not ask after a 3 star trip', async () => {
    const { d, requestReview } = deps();
    expect(await createStoreReviewPrompter(d)({ rating: 3, minRating: 4 })).toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('does not ask when the store has no rating sheet', async () => {
    for (const over of [{ available: false }, { hasAction: false }]) {
      const { d, store, requestReview } = deps(over);
      expect(await createStoreReviewPrompter(d)({ rating: 5, minRating: 4 })).toBe(false);
      expect(requestReview).not.toHaveBeenCalled();
      expect(store.has(STORE_REVIEW_KEY)).toBe(false);
    }
  });

  it('never throws, even when the native module fails', async () => {
    const { d } = deps({ requestFails: true });
    await expect(createStoreReviewPrompter(d)({ rating: 5, minRating: 4 })).resolves.toBe(false);
  });

  it('does not ask, and does not throw, in a binary without the native module', async () => {
    const { d, store } = deps({ moduleMissing: true });
    await expect(createStoreReviewPrompter(d)({ rating: 5, minRating: 4 })).resolves.toBe(false);
    expect(store.has(STORE_REVIEW_KEY)).toBe(false);
  });

  it('refuses a second call while the first one is still running', async () => {
    const { d, requestReview } = deps();
    const ask = createStoreReviewPrompter(d);
    const results = await Promise.all([ask({ rating: 5, minRating: 4 }), ask({ rating: 5, minRating: 4 })]);
    expect(results).toEqual([true, false]);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });
});
