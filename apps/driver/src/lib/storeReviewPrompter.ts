import { shouldAskForStoreReview, type StoreReviewInput } from '@tricigo/utils';

/** Where this installation remembers the last time it asked for a store rating. */
export const STORE_REVIEW_KEY = '@tricigo/store_review_last_asked_at';

export interface StoreReviewApi {
  isAvailableAsync(): Promise<boolean>;
  hasAction(): Promise<boolean>;
  requestReview(): Promise<void>;
}

export interface StoreReviewDeps {
  storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
  };
  /**
   * Loads expo-store-review on first use. It throws in a binary built without the native
   * module (an old dev client), so it is called inside the prompter's try, never at import.
   */
  loadStoreReview: () => StoreReviewApi;
  now?: () => Date;
}

export type StoreReviewTrigger = Omit<StoreReviewInput, 'now' | 'lastAskedAt'>;

/**
 * Asks the store for its rating sheet when the trigger qualifies. Never throws: asking for a
 * rating must not break the flow that calls it. Returns whether the sheet was requested; the
 * store may still decide not to show it. A call made while another one runs returns false.
 */
export function createStoreReviewPrompter(deps: StoreReviewDeps) {
  let running = false;
  return async function maybeRequestStoreReview(trigger: StoreReviewTrigger): Promise<boolean> {
    if (running) return false;
    running = true;
    try {
      const now = (deps.now ?? (() => new Date()))();
      const lastAskedAt = await deps.storage.getItem(STORE_REVIEW_KEY);
      if (!shouldAskForStoreReview({ ...trigger, now, lastAskedAt })) return false;
      const storeReview = deps.loadStoreReview();
      if (!(await storeReview.isAvailableAsync())) return false;
      if (!(await storeReview.hasAction())) return false;
      // Remember it before asking: if the store shows nothing, the next try still waits.
      await deps.storage.setItem(STORE_REVIEW_KEY, now.toISOString());
      await storeReview.requestReview();
      return true;
    } catch {
      return false;
    } finally {
      running = false;
    }
  };
}
