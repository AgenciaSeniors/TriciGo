import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-170 review round 2 (TG170-P1-01): a selection made while a periodic check is in flight is
// not dropped; its driver read runs once that check ends. Guest watcher, real stores, backend mocked.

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
import { startRideWatcher, startGuestRideWatcher } from '../rideWatcher';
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
const reads = () => getRideWithDriver.mock.calls.map((c) => c[0]);

describe('a selection during an in-flight check keeps its driver read (TG-170 review P1-01, round 2)', () => {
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

  it('reads review A again when it is selected while a periodic check is pending', async () => {
    const a = done('ride-a', 'driver-a');
    const b = done('ride-b', 'driver-b');
    useRideStore.getState().queueRideReview(a);
    useRideStore.getState().queueRideReview(b);
    useRideStore.getState().selectRide(a.id);
    getRideWithDriver.mockImplementation(async (id: string) => (id === a.id ? card(a, 'Ana A.') : card(b, 'Bea B.')));

    stop = startGuestRideWatcher('rider-1');
    await settle();
    expect(shown()?.id).toBe(a.id);

    useRideStore.getState().selectRide(b.id);
    await settle();
    expect(shown()?.id).toBe(b.id);
    expect(reads()).toEqual([a.id, b.id]);

    // The next periodic check (no active rides: one every 20 s) hangs on its read.
    let releaseCheck: (rows: Ride[]) => void = () => undefined;
    getActiveRides.mockImplementationOnce(() => new Promise((resolve) => { releaseCheck = resolve; }));
    const lookups = getActiveRides.mock.calls.length;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(getActiveRides.mock.calls.length).toBe(lookups + 1);

    // A is selected again while that check is pending: its read must not be lost.
    useRideStore.getState().selectRide(a.id);
    await settle();
    releaseCheck([]);
    await settle();

    expect(reads()).toEqual([a.id, b.id, a.id]);
    expect(useRideStore.getState().activeRide?.id).toBe(a.id);
    expect(shown()?.id).toBe(a.id);
    expect(shown()?.driver_user_id).toBe('user-driver-a');
    expect(canRate()).toBe(true);

    // Terminal reviews are never read on a timer.
    await vi.advanceTimersByTimeAsync(126_000);
    expect(reads()).toEqual([a.id, b.id, a.id]);
    expect(canRate()).toBe(true);
  });
});

describe.each(['single', 'guest'] as const)('a foreground return during a pending poll, %s watcher', (kind) => {
  let stop: (() => void) | null = null;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    useRideStore.setState(INITIAL, true);
    useAuthStore.setState({ user: { id: 'rider-1' } as never });
    getActiveRide.mockReset();
    getActiveRides.mockReset();
    getRideWithDriver.mockReset();
    appStateListener = null;
  });
  afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

  it('is served when the poll ends, not dropped', async () => {
    const ride = { ...done('ride-1', 'driver-1'), status: 'accepted', completed_at: null, final_fare_cup: null } as unknown as Ride;
    const poll = kind === 'single' ? getActiveRide : getActiveRides;
    const answer = kind === 'single' ? ride : [ride];
    poll.mockImplementation(async () => answer);
    const times: number[] = [];
    let full = false;
    getRideWithDriver.mockImplementation(async () => {
      times.push(Date.now());
      return card(ride, 'Carlos H.', full ? {} : { vehicle_plate: null, vehicle_make: null, detail_unresolved: ['vehicle'] });
    });
    if (kind === 'guest') useRideStore.setState({ guestRidesEnabled: true });
    const t0 = Date.now();
    stop = kind === 'single' ? startRideWatcher('rider-1') : startGuestRideWatcher('rider-1');
    await settle();
    await vi.advanceTimersByTimeAsync(4_000); // partial card read at 0 and 3 s; the next is due at 9 s
    expect(times.map((t) => t - t0)).toEqual([0, 3_000]);

    let release: () => void = () => undefined;
    poll.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(answer); }));
    await vi.advanceTimersByTimeAsync(2_000); // the 6 s poll hangs
    await vi.advanceTimersByTimeAsync(500);
    full = true;
    appStateListener?.('active'); // back in the app while the poll is pending
    await settle();
    await vi.advanceTimersByTimeAsync(500);
    release();
    await settle();

    // The foreground read ran at 7 s, not at the 9 s backoff.
    expect(times.map((t) => t - t0)).toEqual([0, 3_000, 7_000]);
    expect(shown()?.vehicle_plate).toBe('A111111');
  });
});
