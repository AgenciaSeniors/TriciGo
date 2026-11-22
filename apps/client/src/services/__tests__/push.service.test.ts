import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { scheduleLocalNotification } from '../push.service';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-notifications', () => ({
  scheduleNotificationAsync: vi.fn(async () => 'notification-id'),
}));
vi.mock('expo-device', () => ({ isDevice: true }));
vi.mock('@tricigo/api', () => ({
  getSupabaseClient: vi.fn(),
  notificationService: {},
}));
vi.mock('@/hooks/useNotifications', () => ({ resolveExpoPushToken: vi.fn() }));
vi.mock('@/lib/appNotifications', () => ({ ensureAndroidRidesChannel: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('scheduleLocalNotification', () => {
  // Moving channelId back into content would silently use Android's fallback channel.
  it('selects the Android rides channel through the immediate trigger', async () => {
    Platform.OS = 'android';
    await scheduleLocalNotification('Driver assigned', 'Your driver is on the way');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledExactlyOnceWith({
      content: { title: 'Driver assigned', body: 'Your driver is on the way' },
      trigger: { channelId: 'rides' },
    });
  });

  it('keeps a null immediate trigger on iOS', async () => {
    Platform.OS = 'ios';
    await scheduleLocalNotification('Driver assigned', 'Your driver is on the way');

    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledExactlyOnceWith({
      content: { title: 'Driver assigned', body: 'Your driver is on the way' },
      trigger: null,
    });
  });
});
