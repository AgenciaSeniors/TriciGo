import { shouldAskForStoreReview, type StoreReviewInput } from '@tricigo/utils';

/** Where this installation remembers the last time it asked for a store rating. */
export const STORE_REVIEW_KEY = '@tricigo/store_review_last_asked_at';

export interface StoreReviewDeps {
  storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
  };
  storeReview: {
    isAvailableAsync(): Promise<boolean>;
    hasAction(): Promise<boolean>;
    requestReview(): Promise<void>;
  };
  now?: () => Date;
}

export type StoreReviewTrigger = Omit<StoreReviewInput, 'now' | 'lastAskedAt'>;

/**
 * Asks the store for its rating sheet when the trigger qualifies. Never throws: asking for a
 * rating must not break the flow that calls it. Returns whether the sheet was requested; the
 * store may still decide not to show it.
 */
export function createStoreReviewPrompter(deps: StoreReviewDeps) {
  return async function maybeRequestStoreReview(trigger: StoreReviewTrigger): Promise<boolean> {
    try {
      const now = (deps.now ?? (() => new Date()))();
      const lastAskedAt = await deps.storage.getItem(STORE_REVIEW_KEY);
      if (!shouldAskForStoreReview({ ...trigger, now, lastAskedAt })) return false;
      if (!(await deps.storeReview.isAvailableAsync())) return false;
      if (!(await deps.storeReview.hasAction())) return false;
      // Remember it before asking: if the store shows nothing, the next try still waits.
      await deps.storage.setItem(STORE_REVIEW_KEY, now.toISOString());
      await deps.storeReview.requestReview();
      return true;
    } catch {
      return false;
    }
  };
}
