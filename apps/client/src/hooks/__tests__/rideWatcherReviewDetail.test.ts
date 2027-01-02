import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-170 review TG170-P1-01: a completed ride picked from the rating queue still gets its driver.
// Guest watcher and real ride store; only the backend is mocked.

let appStateListener: ((state: string) => void) | null = null;
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((_event: string, fn: (state: string) => void) => {
      appStateListener = fn;
      return { remove: vi.fn(() => { appStateListener = null; }) };
    }),
  },
}));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('expo-notifications', () => ({
  scheduleNotificationAsync: vi.fn(async () => 'id'),
  cancelScheduledNotificationAsync: vi.fn(async () => undefined),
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
  deliveryVehicleToSlug: (v: string) => v,
  RIDE_CONFIG: { MAX_WAYPOINTS: 3 },
}));
vi.mock('@/hooks/rideStatusEffects', () => ({ fireRideStatusEffects: vi.fn() }));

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
}));

import { useRideStore } from '@/stores/ride.store';
import { useAuthStore } from '@/stores/auth.store';
import { startGuestRideWatcher } from '../rideWatcher';
import type { Ride } from '@tricigo/types';

const INITIAL = useRideStore.getState();
const AT = '2026-12-18T10:00:00Z';
function done(id: string, driver: string): Ride {
  return {
    id, customer_id: 'rider-1', status: 'completed', driver_id: driver, vehicle_id: `veh-${id}`,
    service_type: 'triciclo_basico', payment_method: 'cash', estimated_fare_cup: 1500, estimated_fare_trc: 1500,
    final_fare_cup: 1500, updated_at: AT, completed_at: AT, version: 9,
  } as unknown as Ride;
}
function card(ride: Ride, name: string, extra: Record<string, unknown> = {}) {
  return { ...ride, driver_user_id: `user-${ride.driver_id}`, driver_name: name, driver_avatar_url: null,
    vehicle_plate: 'A111111', vehicle_make: 'Lada', ...extra };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const shown = () => useRideStore.getState().rideWithDriver;
const canRate = () => !!shown()?.driver_user_id && shown()?.id === useRideStore.getState().activeRide?.id;

describe('rating queue keeps the driver card (TG-170 review P1-01)', () => {
  let stop: (() => void) | null = null;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    useRideStore.setState(INITIAL, true);
    useAuthStore.setState({ user: { id: 'rider-1' } as never });
    getActiveRide.mockReset();
    getActiveRides.mockReset().mockResolvedValue([]);
    getRideWithDriver.mockReset();
    useRideStore.setState({ guestRidesEnabled: true });
  });
  afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

  it('reads the driver of each selected review, drops late answers, never retries terminal rides', async () => {
    const a = done('ride-a', 'driver-a');
    const b = done('ride-b', 'driver-b');
    useRideStore.getState().queueRideReview(a);
    useRideStore.getState().queueRideReview(b);
    useRideStore.getState().selectRide(a.id);

    // The answer for A is slow: it arrives after B is selected and must not land.
    let releaseA: (v: unknown) => void = () => undefined;
    getRideWithDriver.mockImplementation((id: string) => (id === a.id
      ? new Promise((resolve) => { releaseA = resolve; })
      : Promise.resolve(card(b, 'Bea B.', { vehicle_plate: null, vehicle_make: null, detail_unresolved: ['vehicle'] }))));

    stop = startGuestRideWatcher('rider-1');
    await settle();
    expect(getRideWithDriver).toHaveBeenCalledWith(a.id);

    useRideStore.getState().selectRide(b.id);
    await settle();
    // The selection change runs a foreground check once the first one ends.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(getRideWithDriver).toHaveBeenCalledWith(b.id);
    expect(shown()?.id).toBe(b.id);
    expect(shown()?.driver_name).toBe('Bea B.');
    expect(canRate()).toBe(true);

    releaseA(card(a, 'Ana A.'));
    await settle();
    expect(shown()?.id).toBe(b.id); // the late answer for A was dropped

    // B's card is partial, but B is completed: no periodic retries.
    const readsAfterB = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(getRideWithDriver.mock.calls.length).toBe(readsAfterB);

    // Back to A: its driver is read again and it can be rated.
    getRideWithDriver.mockImplementation(async (id: string) => (id === a.id ? card(a, 'Ana A.') : null));
    useRideStore.getState().selectRide(a.id);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown()?.id).toBe(a.id);
    expect(shown()?.driver_name).toBe('Ana A.');
    expect(canRate()).toBe(true);
    const readsAfterA = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(getRideWithDriver.mock.calls.length).toBe(readsAfterA);
  });
});
