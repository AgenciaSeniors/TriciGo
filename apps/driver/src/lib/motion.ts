import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { bootMotion } from '@tricigo/ui/motion';

/**
 * How much this phone moves things (TG-457), decided when the app loads and
 * before anything is drawn. Call the result with whether the opening stuttered.
 */
export const reportOpening = bootMotion({
  device: {
    os: Platform.OS,
    totalMemory: Device.totalMemory ?? null,
    apiLevel: Device.platformApiLevel ?? null,
    yearClass: Device.deviceYearClass ?? null,
  },
  version: Constants.expoConfig?.version ?? '',
  storage: AsyncStorage,
});
