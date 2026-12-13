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

/** Calm: the rider is on the home screen, with no trip being booked or in progress. */
export function isRiderCalm(): boolean {
  const { activeRide, flowStep } = useRideStore.getState();
  return !activeRide && flowStep === 'idle';
}

// The calm moment is the next visit: the app starts, or comes back to the foreground, and the
// rider stays on the home screen for a few seconds. This module loads with the home screen.
if (Platform.OS !== 'web') {
  watchCalmMoments({
    appState: AppState,
    isCalm: isRiderCalm,
    subscribe: (listener) => useRideStore.subscribe(listener),
    ask: prompter.askIfDue,
  });
}
