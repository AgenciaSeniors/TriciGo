import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Notifications from 'expo-notifications';
import type { Ride } from '@tricigo/types';
import { useRideStore } from '../ride.store';

vi.mock('expo-notifications', () => ({
  scheduleNotificationAsync: vi.fn(async () => 'notification-id'),
  cancelScheduledNotificationAsync: vi.fn(async () => undefined),
}));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock('@tricigo/utils', () => ({
  logger: { warn: vi.fn() },
  deliveryVehicleToSlug: vi.fn(),
  RIDE_CONFIG: { MAX_WAYPOINTS: 3 },
}));

const ride = (status: Ride['status']): Ride => ({ id: 'ride-1', status }) as Ride;

beforeEach(() => {
  useRideStore.setState({ activeRide: null, flowStep: 'idle' });
  vi.clearAllMocks();
});

describe('ride store notifications', () => {
  it('only stores an accepted ride when setActiveRide replaces a searching ride', () => {
    useRideStore.getState().setActiveRide(ride('searching'));
    useRideStore.getState().setActiveRide(ride('accepted'));

    expect(useRideStore.getState().activeRide?.status).toBe('accepted');
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  // The duplicate notifier was in updateRideFromRealtime, not setActiveRide.
  // Restoring it would notify for each of these transitions a second time.
  it.each(['accepted', 'arrived_at_pickup', 'completed'] as const)(
    'updates to %s without publishing a local notification', (status) => {
      useRideStore.getState().setActiveRide(ride('searching'));
      useRideStore.getState().updateRideFromRealtime(ride(status));

      expect(useRideStore.getState().activeRide?.status).toBe(status);
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    },
  );
});
