import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { isTripShared } from '../sharedTrip';
import { forgetRideShareToken, rememberRideShareToken } from '../rideShareToken';
import { useRideStore } from '@/stores/ride.store';

// Cross-review fix-qa-round6-v3 R1-01: re-sharing from the safety sheet after
// "Dejar de compartir" created a new token on the server but left the store
// with null, so "Dejar de compartir" stayed hidden.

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

const ride = (over: Partial<Ride>): Ride => ({ id: 'ride-1', status: 'in_progress', share_token: null, ...over }) as Ride;

beforeEach(() => {
  useRideStore.setState({ activeRide: null });
});

describe('rememberRideShareToken', () => {
  it('a token created after "Dejar de compartir" reaches the ride on screen', () => {
    useRideStore.setState({ activeRide: ride({ share_token: null }) });
    rememberRideShareToken('ride-1', 'new-token');
    const active = useRideStore.getState().activeRide;
    expect(active?.share_token).toBe('new-token');
    // With the rider's mark, the indicator and the revoke button come back.
    expect(isTripShared({ shareToken: active?.share_token, sharedByRider: true, autoShareContacts: 0 })).toBe(true);
  });

  it('keeps the fields the store has now, not an older copy of the ride', () => {
    useRideStore.setState({ activeRide: ride({ status: 'arrived_at_destination' }) });
    rememberRideShareToken('ride-1', 'new-token');
    expect(useRideStore.getState().activeRide).toMatchObject({ status: 'arrived_at_destination', share_token: 'new-token' });
  });

  it('does not touch another ride', () => {
    useRideStore.setState({ activeRide: ride({ id: 'ride-2', share_token: null }) });
    rememberRideShareToken('ride-1', 'new-token');
    expect(useRideStore.getState().activeRide?.share_token).toBeNull();
  });

  it('does nothing without a ride, without a token, or with the same token', () => {
    rememberRideShareToken('ride-1', 'new-token');
    expect(useRideStore.getState().activeRide).toBeNull();

    const current = ride({ share_token: 'same' });
    useRideStore.setState({ activeRide: current });
    rememberRideShareToken('ride-1', null);
    rememberRideShareToken('ride-1', 'same');
    expect(useRideStore.getState().activeRide).toBe(current);
  });
});

// Dispatch review of #1261: "Dejar de compartir" wrote back the ride captured
// before the request, so an older status returned to the store.
describe('forgetRideShareToken', () => {
  it('clears the token and keeps the fields the store has now', () => {
    useRideStore.setState({ activeRide: ride({ status: 'arrived_at_pickup', share_token: 'live' }) });
    forgetRideShareToken('ride-1');
    expect(useRideStore.getState().activeRide).toMatchObject({ status: 'arrived_at_pickup', share_token: null });
  });

  it('does not touch another ride', () => {
    useRideStore.setState({ activeRide: ride({ id: 'ride-2', share_token: 'live' }) });
    forgetRideShareToken('ride-1');
    expect(useRideStore.getState().activeRide?.share_token).toBe('live');
  });

  it('does nothing without a ride or when the token is already gone', () => {
    forgetRideShareToken('ride-1');
    expect(useRideStore.getState().activeRide).toBeNull();

    const current = ride({ share_token: null });
    useRideStore.setState({ activeRide: current });
    forgetRideShareToken('ride-1');
    expect(useRideStore.getState().activeRide).toBe(current);
  });
});
