import AsyncStorage from '@react-native-async-storage/async-storage';
import * as StoreReview from 'expo-store-review';
import { createStoreReviewPrompter } from './storeReviewPrompter';

/** Asks for a store rating when the trigger qualifies (see storeReviewPrompter). Never throws. */
export const maybeRequestStoreReview = createStoreReviewPrompter({ storage: AsyncStorage, storeReview: StoreReview });
