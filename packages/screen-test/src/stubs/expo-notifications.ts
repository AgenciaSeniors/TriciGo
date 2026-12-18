// Screen tests — stand-in for expo-notifications: no permission prompts, no
// tokens, nothing scheduled.
import { vi } from 'vitest';

const subscription = { remove: () => undefined };

export const getPermissionsAsync = vi.fn(async () => ({ status: 'undetermined', granted: false, canAskAgain: true }));
export const requestPermissionsAsync = vi.fn(async () => ({ status: 'denied', granted: false, canAskAgain: false }));
export const getExpoPushTokenAsync = vi.fn(async () => ({ data: 'ExponentPushToken[screen-test]', type: 'expo' }));
export const getDevicePushTokenAsync = vi.fn(async () => ({ data: 'screen-test', type: 'android' }));
export const setNotificationHandler = vi.fn();
export const setNotificationChannelAsync = vi.fn(async () => null);
export const scheduleNotificationAsync = vi.fn(async () => 'notification-id');
export const cancelScheduledNotificationAsync = vi.fn(async () => undefined);
export const cancelAllScheduledNotificationsAsync = vi.fn(async () => undefined);
export const dismissAllNotificationsAsync = vi.fn(async () => undefined);
export const dismissNotificationAsync = vi.fn(async () => undefined);
export const setBadgeCountAsync = vi.fn(async () => true);
export const getBadgeCountAsync = vi.fn(async () => 0);
export const getLastNotificationResponseAsync = vi.fn(async () => null);
export const addNotificationReceivedListener = vi.fn(() => subscription);
export const addNotificationResponseReceivedListener = vi.fn(() => subscription);
export const addPushTokenListener = vi.fn(() => subscription);
export const registerTaskAsync = vi.fn(async () => undefined);
export const unregisterTaskAsync = vi.fn(async () => undefined);
export const AndroidImportance = { DEFAULT: 3, HIGH: 4, MAX: 5, LOW: 2, MIN: 1, NONE: 0 };
export const AndroidNotificationPriority = { DEFAULT: 'default', HIGH: 'high', MAX: 'max', LOW: 'low', MIN: 'min' };
export const SchedulableTriggerInputTypes = { TIME_INTERVAL: 'timeInterval', DATE: 'date', DAILY: 'daily' };
