import { shouldAskForStoreReview, type StoreReviewInput } from '@tricigo/utils';

/** Where this installation remembers the last time it asked for a store rating. */
export const STORE_REVIEW_KEY = '@tricigo/store_review_last_asked_at';

/**
 * When a trip rating qualified for a store rating that was not asked for yet (an ISO date).
 * The store sheet waits for a calm moment instead of following the trip rating (TG-114).
 */
export const STORE_REVIEW_PENDING_KEY = '@tricigo/store_review_pending_since';

/** How long the app stays in the foreground, with nothing in progress, before it asks. */
export const STORE_REVIEW_CALM_MS = 5_000;

export interface StoreReviewApi {
  isAvailableAsync(): Promise<boolean>;
  hasAction(): Promise<boolean>;
  requestReview(): Promise<void>;
}

export interface StoreReviewDeps {
  storage: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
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
 * The store's rating sheet, in two steps (TG-114). Asking right after a trip rating put two
 * requests in a row (rate the trip, then rate the app), so a rating that qualifies only notes
 * the good moment, and the app asks later, at a calm moment (see watchCalmMoments). The limits
 * stay those of shouldAskForStoreReview. Neither step throws: asking for a rating must not
 * break the flow that calls it.
 */
export function createStoreReviewPrompter(deps: StoreReviewDeps) {
  const now = () => (deps.now ?? (() => new Date()))();
  let running = false;

  /**
   * After a trip rating. A rating that qualifies is kept for later; one that does not forgets
   * an older good one, so the app never asks right after a bad trip. Never asks. Returns
   * whether a good moment is now waiting.
   */
  async function noteRating(trigger: StoreReviewTrigger): Promise<boolean> {
    try {
      const at = now();
      const lastAskedAt = await deps.storage.getItem(STORE_REVIEW_KEY);
      if (!shouldAskForStoreReview({ ...trigger, now: at, lastAskedAt })) {
        await deps.storage.removeItem(STORE_REVIEW_PENDING_KEY);
        return false;
      }
      await deps.storage.setItem(STORE_REVIEW_PENDING_KEY, at.toISOString());
      return true;
    } catch {
      return false;
    }
  }

  /**
   * At a calm moment. Asks the store for its rating sheet when a good moment is waiting and
   * the limits still allow it. Returns whether the sheet was requested; the store may still
   * decide not to show it. A call made while another one runs returns false. `stillCalm` says
   * whether the moment lasts: activity that starts while the store answers ends it, and the
   * good trip waits for the next one.
   */
  async function askIfDue(pendingBefore?: Date, stillCalm: () => boolean = () => true): Promise<boolean> {
    if (running) return false;
    running = true;
    try {
      const pending = await deps.storage.getItem(STORE_REVIEW_PENDING_KEY);
      if (!pending) return false;
      // Only a rating from a previous visit qualifies. The startup timer may still
      // be running when a fast trip rating returns the person to the home screen.
      if (pendingBefore && Date.parse(pending) >= pendingBefore.getTime()) return false;
      const at = now();
      const lastAskedAt = await deps.storage.getItem(STORE_REVIEW_KEY);
      // The rating and trip limits were checked when the moment was noted.
      if (!shouldAskForStoreReview({ now: at, lastAskedAt })) {
        await deps.storage.removeItem(STORE_REVIEW_PENDING_KEY);
        return false;
      }
      const storeReview = deps.loadStoreReview();
      if (!(await storeReview.isAvailableAsync())) return false;
      if (!(await storeReview.hasAction())) return false;
      if (!stillCalm()) return false;
      // Remember it before asking: if the store shows nothing, the next try still waits.
      await deps.storage.setItem(STORE_REVIEW_KEY, at.toISOString());
      await deps.storage.removeItem(STORE_REVIEW_PENDING_KEY);
      if (!stillCalm()) {
        // Activity started while saving: put both back, so the next calm moment asks.
        if (lastAskedAt) await deps.storage.setItem(STORE_REVIEW_KEY, lastAskedAt);
        else await deps.storage.removeItem(STORE_REVIEW_KEY);
        await deps.storage.setItem(STORE_REVIEW_PENDING_KEY, pending);
        return false;
      }
      await storeReview.requestReview();
      return true;
    } catch {
      return false;
    } finally {
      running = false;
    }
  }

  return { noteRating, askIfDue };
}

export interface AppStateLike {
  currentState: string;
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void };
}

/**
 * Calls `ask` once per foreground visit, after STORE_REVIEW_CALM_MS of uninterrupted calm.
 * Store changes notify `subscribe`; activity or leaving the app cancels the wait. The visit
 * cutoff stays fixed when calm restarts, so a rating from this visit never qualifies. Activity
 * while `ask` is still running ends that attempt (its `stillCalm` turns false), and the visit
 * gets another chance after a new full calm wait. A visit whose wait ends while an attempt of
 * an earlier visit is still running waits for that attempt to finish and then for a new full
 * calm wait: the store is never asked twice at once, and the old attempt does not use up the
 * new visit's chance.
 */
export function watchCalmMoments({
  appState,
  isCalm,
  subscribe,
  ask,
}: {
  appState: AppStateLike;
  isCalm: () => boolean;
  subscribe: (listener: () => void) => () => void;
  ask: (pendingBefore: Date, stillCalm: () => boolean) => Promise<unknown>;
}): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let visitStartedAt: Date | null = null;
  let attempted = false;
  let stopped = false;
  // The attempt `ask` is running, if any. Activity or leaving the app ends it.
  let current: { ended: boolean } | null = null;
  // Settles when the last `ask` call has finished, even one of an earlier visit.
  let inFlight: Promise<void> | null = null;
  const endCurrent = () => {
    if (current) current.ended = true;
    current = null;
  };
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const update = () => {
    if (!visitStartedAt || appState.currentState !== 'active' || !isCalm()) {
      cancel();
      endCurrent();
      return;
    }
    if (attempted || timer !== null) return;
    const cutoff = visitStartedAt;
    timer = setTimeout(() => {
      timer = null;
      if (appState.currentState !== 'active' || !isCalm()) return;
      if (inFlight) {
        // An attempt of an earlier visit is still asking the store (TG-114 UX-03). This visit
        // keeps its chance: once that attempt ends, it waits for a full calm time again.
        void inFlight.then(() => {
          if (!stopped && !attempted && visitStartedAt === cutoff) update();
        });
        return;
      }
      attempted = true;
      const attempt = { ended: false };
      current = attempt;
      const stillCalm = () => !attempt.ended && appState.currentState === 'active' && isCalm();
      const run: Promise<void> = Promise.resolve(ask(cutoff, stillCalm)).then(
        (asked) => {
          if (current === attempt) current = null;
          // Ended by activity before the store was asked: this visit waits for calm again.
          if (!stopped && asked !== true && attempt.ended && visitStartedAt === cutoff) {
            attempted = false;
            update();
          }
        },
        () => {
          if (current === attempt) current = null;
        },
      );
      inFlight = run;
      // Registered first, so it runs before any visit that waits for this attempt.
      void run.then(() => {
        if (inFlight === run) inFlight = null;
      });
    }, STORE_REVIEW_CALM_MS);
  };
  const onAppState = (state: string) => {
    cancel();
    endCurrent();
    visitStartedAt = state === 'active' ? new Date() : null;
    attempted = false;
    update();
  };
  const subscription = appState.addEventListener('change', onAppState);
  const unsubscribe = subscribe(update);
  onAppState(appState.currentState);
  return () => {
    stopped = true;
    cancel();
    endCurrent();
    unsubscribe();
    subscription.remove();
  };
}
