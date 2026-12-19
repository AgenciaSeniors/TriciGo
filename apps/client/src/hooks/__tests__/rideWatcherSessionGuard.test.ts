import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-170 review v6, B3: a late answer about a ride (the driver card read at acceptance, the final
// read when the ride leaves the active list) never lands after a logout, an account switch or a
// stopped watcher. Runs the real fireRideStatusEffects, so the acceptance read is the one the app makes.

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
}));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('expo-notifications', () => ({
  scheduleNotificationAsync: vi.fn(async () => 'id'),
  cancelScheduledNotificationAsync: vi.fn(async () => undefined),
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
}));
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
  playSound: vi.fn(),
  deliveryVehicleToSlug: (v: string) => v,
  RIDE_CONFIG: { MAX_WAYPOINTS: 3 },
}));
vi.mock('@/services/predictionCache', () => ({ invalidatePredictionCache: vi.fn(async () => undefined) }));
vi.mock('@/services/push.service', () => ({ scheduleLocalNotification: vi.fn() }));

const getActiveRide = vi.fn();
const getActiveRides = vi.fn();
const getRideWithDriver = vi.fn();
vi.mock('@tricigo/api', () => ({
  rideService: {
    getActiveRide: (...a: unknown[]) => getActiveRide(...a),
    getActiveRides: (...a: unknown[]) => getActiveRides(...a),
    getRideById: vi.fn(async () => null),
    getRideWithDriver: (...a: unknown[]) => getRideWithDriver(...a),
    subscribeToRide: () => ({ unsubscribe: () => undefined }),
    touchSearchingRide: vi.fn(async () => undefined),
  },
  serverNowMs: () => Date.now(),
}));

import { useRideStore } from '@/stores/ride.store';
import { useAuthStore } from '@/stores/auth.store';
import { startRideWatcher, startGuestRideWatcher } from '../rideWatcher';
import type { Ride } from '@tricigo/types';

const INITIAL = useRideStore.getState();
const AT = '2026-12-18T10:00:00Z';

function row(status: string, over: Record<string, unknown> = {}): Ride {
  return {
    id: 'ride-1', customer_id: 'rider-1', status, driver_id: status === 'searching' ? null : 'driver-1',
    vehicle_id: status === 'searching' ? null : 'veh-1', service_type: 'triciclo_basico', payment_method: 'cash',
    estimated_fare_cup: 1500, estimated_fare_trc: 1500, final_fare_cup: status === 'completed' ? 1500 : null,
    version: { searching: 1, accepted: 2, in_progress: 5, completed: 9 }[status] ?? 3,
    updated_at: { searching: '2026-12-18T09:40:00Z', accepted: '2026-12-18T09:41:00Z',
      in_progress: '2026-12-18T09:50:00Z', completed: AT }[status] ?? AT,
    ...over,
  } as unknown as Ride;
}
function card(ride: Ride) {
  return { ...ride, driver_user_id: 'user-driver-1', driver_name: 'Ana A.', driver_avatar_url: null,
    vehicle_plate: 'A222222', vehicle_make: 'Lada' };
}
/** A read the test answers when it wants. */
function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { release = resolve; });
  return { promise, release };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const shown = () => useRideStore.getState().rideWithDriver;

type Kind = 'single' | 'guest';
type Leave = 'logout' | 'switch';
let stop: (() => void) | null = null;

function leave(how: Leave) {
  useAuthStore.setState({ user: how === 'logout' ? null : ({ id: 'rider-2' } as never) });
}

describe.each<[Kind, Leave]>([
  ['single', 'logout'], ['single', 'switch'], ['guest', 'logout'], ['guest', 'switch'],
])('a late answer after leaving the account, %s watcher, %s (TG-170 B3)', (kind, how) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    useRideStore.setState(INITIAL, true);
    useAuthStore.setState({ user: { id: 'rider-1' } as never });
    getActiveRide.mockReset();
    getActiveRides.mockReset();
    getRideWithDriver.mockReset();
  });
  afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

  function start(first: Ride, next: Ride | null) {
    if (kind === 'single') {
      getActiveRide.mockResolvedValueOnce(first).mockResolvedValue(next);
      stop = startRideWatcher('rider-1');
    } else {
      useRideStore.setState({ guestRidesEnabled: true });
      getActiveRides.mockResolvedValueOnce([first]).mockResolvedValue(next ? [next] : []);
      stop = startGuestRideWatcher('rider-1');
    }
  }

  it('the driver card read at acceptance installs nothing once released', async () => {
    const read = held<unknown>();
    getRideWithDriver.mockImplementation(() => read.promise);
    start(row('searching'), row('accepted'));
    await settle();
    expect(useRideStore.getState().activeRide?.status).toBe('searching');

    await vi.advanceTimersByTimeAsync(3_000); // the driver accepts; the card read is out
    expect(useRideStore.getState().activeRide?.status).toBe('accepted');
    // One read at acceptance, not one from the effects and another from the watcher (R1).
    expect(getRideWithDriver).toHaveBeenCalledTimes(1);

    leave(how);
    read.release(card(row('accepted')));
    await settle();
    expect(shown()).toBeNull();
  });

  it('the final read of a finished ride changes nothing once released', async () => {
    getRideWithDriver.mockResolvedValueOnce(card(row('in_progress')));
    start(row('in_progress'), null);
    await settle();
    expect(useRideStore.getState().activeRide?.status).toBe('in_progress');
    const flowBefore = useRideStore.getState().flowStep;
    const cardBefore = shown();

    const read = held<unknown>();
    getRideWithDriver.mockImplementation(() => read.promise);
    await vi.advanceTimersByTimeAsync(3_000); // the ride left the active list; the final read is out
    expect(getRideWithDriver).toHaveBeenCalledTimes(2);

    leave(how);
    if (how === 'logout') { stop?.(); stop = null; }
    read.release(card(row('completed')));
    await settle();
    expect(useRideStore.getState().flowStep).toBe(flowBefore);
    expect(useRideStore.getState().flowStep).not.toBe('completed');
    expect(useRideStore.getState().activeRide?.status).not.toBe('completed');
    expect(shown()).toBe(cardBefore);
    expect(useRideStore.getState().pendingReviewsById['ride-1']).toBeUndefined();
  });
});
