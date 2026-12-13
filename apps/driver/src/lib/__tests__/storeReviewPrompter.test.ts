import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStoreReviewPrompter,
  STORE_REVIEW_CALM_MS,
  STORE_REVIEW_KEY,
  STORE_REVIEW_PENDING_KEY,
  watchCalmMoments,
  type AppStateLike,
  type StoreReviewDeps,
} from '../storeReviewPrompter';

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
      removeItem: async (k) => void store.delete(k),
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

const GOOD = { rating: 5, minRating: 4 };

describe('createStoreReviewPrompter: after a trip rating', () => {
  // TG-114: the store sheet came 1.5 s after the rating, two requests in a row.
  it('never asks the store right after a rating, it keeps a good one for later', async () => {
    const { d, store, requestReview } = deps();
    const prompter = createStoreReviewPrompter(d);

    expect(await prompter.noteRating(GOOD)).toBe(true);

    expect(requestReview).not.toHaveBeenCalled();
    expect(store.get(STORE_REVIEW_PENDING_KEY)).toBe(NOW.toISOString());
    expect(store.has(STORE_REVIEW_KEY)).toBe(false);
  });

  it('does not keep a 3 star trip, and forgets an earlier good one', async () => {
    const { d, store } = deps();
    const prompter = createStoreReviewPrompter(d);
    await prompter.noteRating(GOOD);

    expect(await prompter.noteRating({ rating: 3, minRating: 4 })).toBe(false);

    expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(false);
    expect(await prompter.askIfDue()).toBe(false);
  });

  it('does not keep a good trip from a driver with fewer than 5 trips', async () => {
    const { d, store } = deps();
    const prompter = createStoreReviewPrompter(d);
    expect(await prompter.noteRating({ ...GOOD, completedTrips: 4, minTrips: 5 })).toBe(false);
    expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(false);
    expect(await prompter.noteRating({ ...GOOD, completedTrips: 5, minTrips: 5 })).toBe(true);
  });

  it('does not keep a good trip within 120 days of the last ask', async () => {
    const { d, store } = deps({ stored: '2026-10-01T00:00:00Z' });
    expect(await createStoreReviewPrompter(d).noteRating(GOOD)).toBe(false);
    expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(false);
  });
});

describe('createStoreReviewPrompter: at a calm moment', () => {
  it('does not consume a rating from the visit whose startup timer is still running', async () => {
    const { d, store, requestReview } = deps();
    const prompter = createStoreReviewPrompter(d);
    const visitStartedAt = new Date(NOW.getTime() - 1000);
    await prompter.noteRating(GOOD);

    expect(await prompter.askIfDue(visitStartedAt)).toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(true);
    expect(await prompter.askIfDue(new Date(NOW.getTime() + 1000))).toBe(true);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });

  it('asks after a good trip was kept, and remembers when', async () => {
    const { d, store, requestReview } = deps();
    const prompter = createStoreReviewPrompter(d);
    await prompter.noteRating(GOOD);

    expect(await prompter.askIfDue()).toBe(true);

    expect(requestReview).toHaveBeenCalledTimes(1);
    expect(store.get(STORE_REVIEW_KEY)).toBe(NOW.toISOString());
    expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(false);
    // Once: the next calm moment has nothing waiting.
    expect(await prompter.askIfDue()).toBe(false);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });

  it('does not ask when no good trip is waiting', async () => {
    const { d, requestReview } = deps();
    expect(await createStoreReviewPrompter(d).askIfDue()).toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it('does not ask twice within 120 days, even with a good trip waiting', async () => {
    const { d, store, requestReview } = deps({ stored: '2026-10-01T00:00:00Z' });
    store.set(STORE_REVIEW_PENDING_KEY, NOW.toISOString());
    expect(await createStoreReviewPrompter(d).askIfDue()).toBe(false);
    expect(requestReview).not.toHaveBeenCalled();
    expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(false);
  });

  it('does not ask when the store has no rating sheet, and keeps the good trip', async () => {
    for (const over of [{ available: false }, { hasAction: false }]) {
      const { d, store, requestReview } = deps(over);
      const prompter = createStoreReviewPrompter(d);
      await prompter.noteRating(GOOD);
      expect(await prompter.askIfDue()).toBe(false);
      expect(requestReview).not.toHaveBeenCalled();
      expect(store.has(STORE_REVIEW_KEY)).toBe(false);
      expect(store.has(STORE_REVIEW_PENDING_KEY)).toBe(true);
    }
  });

  it('never throws, even when the native module fails', async () => {
    const { d } = deps({ requestFails: true });
    const prompter = createStoreReviewPrompter(d);
    await prompter.noteRating(GOOD);
    await expect(prompter.askIfDue()).resolves.toBe(false);
  });

  it('does not ask, and does not throw, in a binary without the native module', async () => {
    const { d, store } = deps({ moduleMissing: true });
    const prompter = createStoreReviewPrompter(d);
    await prompter.noteRating(GOOD);
    await expect(prompter.askIfDue()).resolves.toBe(false);
    expect(store.has(STORE_REVIEW_KEY)).toBe(false);
  });

  it('refuses a second call while the first one is still running', async () => {
    const { d, requestReview } = deps();
    const prompter = createStoreReviewPrompter(d);
    await prompter.noteRating(GOOD);
    const results = await Promise.all([prompter.askIfDue(), prompter.askIfDue()]);
    expect(results).toEqual([true, false]);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });
});

describe('watchCalmMoments', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function fakeAppState(currentState: string) {
    const listeners = new Set<(state: string) => void>();
    const appState: AppStateLike & { set(state: string): void } = {
      currentState,
      addEventListener: (_type, listener) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
      set(state) {
        appState.currentState = state;
        listeners.forEach((l) => l(state));
      },
    };
    return appState;
  }

  function fakeCalm(initial: boolean) {
    let calm = initial;
    const listeners = new Set<() => void>();
    return {
      isCalm: () => calm,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      set(value: boolean) {
        calm = value;
        listeners.forEach((listener) => listener());
      },
    };
  }

  it('waits five full seconds from calm starting 1 ms before the old deadline', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const calm = fakeCalm(false);
    const ask = vi.fn(async () => true);
    const stop = watchCalmMoments({ appState: fakeAppState('active'), ...calm, ask });

    vi.advanceTimersByTime(4_999);
    calm.set(true);
    vi.advanceTimersByTime(1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4_998);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledExactlyOnceWith(NOW);
    stop();
  });

  it('restarts the wait after activity, keeping the original visit cutoff', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const calm = fakeCalm(true);
    const ask = vi.fn(async () => true);
    const stop = watchCalmMoments({ appState: fakeAppState('active'), ...calm, ask });

    vi.advanceTimersByTime(4_999);
    calm.set(false);
    vi.advanceTimersByTime(1);
    expect(ask).not.toHaveBeenCalled();
    calm.set(true);
    vi.advanceTimersByTime(2_000);
    // A store notification that leaves the app calm must not restart the wait.
    calm.set(true);
    vi.advanceTimersByTime(2_999);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledExactlyOnceWith(NOW);
    // This visit has already had its opportunity, even if activity resumes.
    calm.set(false);
    calm.set(true);
    vi.advanceTimersByTime(5_000);
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
    calm.set(false);
    calm.set(true);
    vi.advanceTimersByTime(5_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('asks once the app has been open and calm for a few seconds after it starts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const ask = vi.fn(async () => true);
    watchCalmMoments({ appState: fakeAppState('active'), isCalm: () => true, subscribe: () => () => {}, ask });

    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenLastCalledWith(NOW);
  });

  it('asks again each time the app comes back to the foreground', () => {
    vi.useFakeTimers();
    const appState = fakeAppState('background');
    const ask = vi.fn(async () => true);
    watchCalmMoments({ appState, isCalm: () => true, subscribe: () => () => {}, ask });

    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS * 2);
    expect(ask).not.toHaveBeenCalled();
    appState.set('active');
    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('does not ask while something is in progress', () => {
    vi.useFakeTimers();
    const ask = vi.fn(async () => true);
    watchCalmMoments({ appState: fakeAppState('active'), isCalm: () => false, subscribe: () => () => {}, ask });

    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS * 3);
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not ask when the person leaves the app before the calm wait is over', () => {
    vi.useFakeTimers();
    const appState = fakeAppState('active');
    const ask = vi.fn(async () => true);
    watchCalmMoments({ appState, isCalm: () => true, subscribe: () => () => {}, ask });

    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS / 2);
    appState.set('background');
    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS * 2);
    expect(ask).not.toHaveBeenCalled();
  });

  it('stops watching', () => {
    vi.useFakeTimers();
    const appState = fakeAppState('active');
    const ask = vi.fn(async () => true);
    const stop = watchCalmMoments({ appState, isCalm: () => true, subscribe: () => () => {}, ask });

    stop();
    appState.set('background');
    appState.set('active');
    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS * 2);
    expect(ask).not.toHaveBeenCalled();
  });
});
