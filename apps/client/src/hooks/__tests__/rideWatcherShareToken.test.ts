import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Dispatch review of #1261: the 3 s poll did not compare share_token. A poll
// that left before a re-share put null back in the store, and no later poll
// fixed it, so "Dejar de compartir" stayed hidden while a live link existed.
// The real ride store and watcher run; the network is mocked like
// rideWatcher.test.ts.

vi.mock('react-native', () => ({
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(async () => 'id') }));
vi.mock('react-native-toast-message', () => ({ default: { show: vi.fn() } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock('@tricigo/utils', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
  triggerHaptic: vi.fn(),
  trackEvent: vi.fn(),
  deliveryVehicleToSlug: (v: string) => v,
  RIDE_CONFIG: { MAX_WAYPOINTS: 3 },
}));
const fireRideStatusEffects = vi.fn();
vi.mock('@/hooks/rideStatusEffects', () => ({
  fireRideStatusEffects: (...a: unknown[]) => fireRideStatusEffects(...a),
}));

const getActiveRide = vi.fn();
const getRideWithDriver = vi.fn();
vi.mock('@tricigo/api', () => ({
  rideService: {
    getActiveRide: (...a: unknown[]) => getActiveRide(...a),
    getRideWithDriver: (...a: unknown[]) => getRideWithDriver(...a),
    subscribeToRide: () => ({ unsubscribe: () => undefined }),
    touchSearchingRide: vi.fn(async () => undefined),
  },
}));

import { useRideStore } from '@/stores/ride.store';
import { useAuthStore } from '@/stores/auth.store';
import { startRideWatcher } from '../rideWatcher';
import { rememberRideShareToken } from '@/lib/rideShareToken';

const INITIAL_STATE = useRideStore.getState();

const ride = (over: Record<string, unknown>) =>
  ({
    id: 'ride-1', customer_id: 'rider-1', status: 'in_progress', driver_id: 'driver-1',
    service_type: 'triciclo_basico', payment_method: 'cash', estimated_fare_cup: 1500,
    estimated_fare_trc: 1500, share_token: null, ...over,
  }) as never;

let stop: (() => void) | null = null;
beforeEach(() => {
  // The watcher runs only for a signed-in account, and drops answers for any other (B3).
  useAuthStore.setState({ user: { id: 'rider-1' } as never });
  vi.useFakeTimers();
  useRideStore.setState(INITIAL_STATE, true);
  getActiveRide.mockReset();
  getRideWithDriver.mockReset();
  getRideWithDriver.mockResolvedValue({ ...(ride({}) as object), driver_name: 'X', vehicle_plate: 'P1' });
  fireRideStatusEffects.mockReset();
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
});

describe('ride watcher and the share token', () => {
  it('a poll in flight during a re-share does not leave the store without the token', async () => {
    getActiveRide.mockResolvedValueOnce(ride({}));
    stop = startRideWatcher('rider-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(useRideStore.getState().activeRide?.share_token).toBeNull();

    // The poll reads the server before the share writes the new token, and the
    // driver reaches the destination meanwhile.
    let answer!: (r: unknown) => void;
    getActiveRide.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    await vi.advanceTimersByTimeAsync(3_000);

    rememberRideShareToken('ride-1', 'new-token');
    answer(ride({ status: 'arrived_at_destination', share_token: null }));
    await vi.advanceTimersByTimeAsync(0);

    // Later polls see the server as it is now.
    getActiveRide.mockResolvedValue(ride({ status: 'arrived_at_destination', share_token: 'new-token' }));
    await vi.advanceTimersByTimeAsync(15_000);

    expect(useRideStore.getState().activeRide?.share_token).toBe('new-token');
  });

  it('a change of the token alone reaches the store without status effects', async () => {
    getActiveRide.mockResolvedValueOnce(ride({ share_token: 'old-token' }));
    stop = startRideWatcher('rider-1');
    await vi.advanceTimersByTimeAsync(0);
    fireRideStatusEffects.mockReset();

    getActiveRide.mockResolvedValue(ride({ share_token: null }));
    await vi.advanceTimersByTimeAsync(3_000);

    expect(useRideStore.getState().activeRide?.share_token).toBeNull();
    expect(useRideStore.getState().activeRide?.status).toBe('in_progress');
    expect(fireRideStatusEffects).not.toHaveBeenCalled();
  });
});
