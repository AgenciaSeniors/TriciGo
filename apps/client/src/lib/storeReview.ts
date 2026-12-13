import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { useRideStore } from '@/stores/ride.store';
import { createStoreReviewPrompter, watchCalmMoments, type StoreReviewApi } from './storeReviewPrompter';

const prompter = createStoreReviewPrompter({
  storage: AsyncStorage,
  // Required on first use: expo-store-review calls requireNativeModule when it loads, which
  // throws in a binary without the module. An import at the top would crash the home screen.
  loadStoreReview: () => require('expo-store-review') as StoreReviewApi,
});

/**
 * After the rider rates a trip: keeps a good one (4+ stars, once every 120 days) for a calm
 * moment later. It never asks right away: that put the store's request right after the trip's
 * (TG-114). Never throws.
 */
export const noteRatingForStoreReview = prompter.noteRating;

let homeFocused = false;
const focusListeners = new Set<() => void>();

/**
 * The home screen says when it is in front and when it is not. Another tab (the wallet, the
 * history) is not a calm moment: the rider went there to do something (TG-114).
 */
export function setHomeFocusedForStoreReview(focused: boolean): void {
  if (homeFocused === focused) return;
  homeFocused = focused;
  focusListeners.forEach((listener) => listener());
}

/** Calm: the rider is on the home screen, with no trip being booked or in progress. */
export function isRiderCalm(): boolean {
  const { activeRide, flowStep } = useRideStore.getState();
  return homeFocused && !activeRide && flowStep === 'idle';
}

/** Calls `listener` when anything isRiderCalm reads changes. */
export function subscribeRiderCalm(listener: () => void): () => void {
  const unsubscribe = useRideStore.subscribe(listener);
  focusListeners.add(listener);
  return () => {
    unsubscribe();
    focusListeners.delete(listener);
  };
}

// The calm moment is the next visit: the app starts, or comes back to the foreground, and the
// rider stays on the home screen for a few seconds (leaving it and coming back waits the full
// time again). This module loads with the home screen.
if (Platform.OS !== 'web') {
  watchCalmMoments({
    appState: AppState,
    isCalm: isRiderCalm,
    subscribe: subscribeRiderCalm,
    ask: prompter.askIfDue,
  });
}
