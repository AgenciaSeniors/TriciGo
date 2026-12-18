import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { createStoreReviewPrompter, watchCalmMoments, type StoreReviewApi } from './storeReviewPrompter';

const prompter = createStoreReviewPrompter({
  storage: AsyncStorage,
  // Required on first use: expo-store-review calls requireNativeModule when it loads, which
  // throws in a binary without the module. An import at the top would crash the home screen.
  loadStoreReview: () => require('expo-store-review') as StoreReviewApi,
});

/**
 * After the driver rates a rider: keeps a good trip (4+ stars, 5+ completed trips, once every
 * 120 days) for a calm moment later. It never asks right away: that put the store's request
 * right after the rider's rating (TG-114). Never throws.
 */
export const noteRatingForStoreReview = prompter.noteRating;

/**
 * Calm: the driver is off shift, with no trip and no offer waiting. While on shift an offer can
 * come at any moment, and the store's sheet would cover it. Until the profile loads the shift
 * is not known yet, so that is not calm either.
 */
export function isDriverCalm(): boolean {
  const { isProfileLoaded, isOnline } = useDriverStore.getState();
  const { activeTrip, incomingRequests } = useDriverRideStore.getState();
  return isProfileLoaded && !isOnline && !activeTrip && incomingRequests.length === 0;
}

// The calm moment is a later visit: the app starts, or comes back to the foreground, and stays
// calm for a few seconds. This module loads with the home screen.
if (Platform.OS !== 'web') {
  watchCalmMoments({
    appState: AppState,
    isCalm: isDriverCalm,
    subscribe: (listener) => {
      const unsubscribeDriver = useDriverStore.subscribe(listener);
      const unsubscribeRide = useDriverRideStore.subscribe(listener);
      return () => {
        unsubscribeDriver();
        unsubscribeRide();
      };
    },
    ask: prompter.askIfDue,
  });
}
