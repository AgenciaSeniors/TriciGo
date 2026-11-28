import AsyncStorage from '@react-native-async-storage/async-storage';
import { createStoreReviewPrompter, type StoreReviewApi } from './storeReviewPrompter';

/** Asks for a store rating when the trigger qualifies (see storeReviewPrompter). Never throws. */
export const maybeRequestStoreReview = createStoreReviewPrompter({
  storage: AsyncStorage,
  // Required on first use: expo-store-review calls requireNativeModule when it loads, which
  // throws in a binary without the module. An import at the top would crash the home screen.
  loadStoreReview: () => require('expo-store-review') as StoreReviewApi,
});
