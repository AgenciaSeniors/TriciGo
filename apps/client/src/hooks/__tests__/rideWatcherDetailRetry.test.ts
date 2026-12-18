import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-170: after a network failure the driver's name and plate come back while the trip is open.
// Both watchers (single ride and guest rides) run against the real ride store.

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
const NETWORK_ERROR = new TypeError('Network request failed');
const AT = '2026-12-18T10:00:00Z';

function makeRide(over: Partial<Ride> = {}): Ride {
  return {
    id: 'ride-1', customer_id: 'rider-1', status: 'accepted', driver_id: 'driver-1', vehicle_id: 'veh-1',
    service_type: 'triciclo_basico', payment_method: 'cash', estimated_fare_cup: 1500, estimated_fare_trc: 1500,
    updated_at: AT, version: 5, ...over,
  } as unknown as Ride;
}
function full(ride: Ride) {
  return { ...ride, driver_name: 'Carlos H.', driver_avatar_url: null, vehicle_plate: 'A222222', vehicle_make: 'Lada' };
}
function partial(ride: Ride) {
  return { ...ride, driver_name: 'Carlos H.', driver_avatar_url: null, vehicle_plate: null, vehicle_make: null, detail_unresolved: ['vehicle'] };
}

type Kind = 'single' | 'guest';
let stop: (() => void) | null = null;
let serverRide: Ride;
function start(kind: Kind) {
  getActiveRide.mockImplementation(async () => serverRide);
  getActiveRides.mockImplementation(async () => (serverRide ? [serverRide] : []));
  if (kind === 'guest') useRideStore.setState({ guestRidesEnabled: true });
  stop = kind === 'single' ? startRideWatcher('rider-1') : startGuestRideWatcher('rider-1');
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const plate = () => useRideStore.getState().rideWithDriver?.vehicle_plate ?? null;
/** Times (ms since start) at which the detail was read. */
function detailCallTimes(t0: number) {
  return getRideWithDriver.mock.invocationCallOrder.map((_, i) => callTimes[i]! - t0);
}
let callTimes: number[] = [];

describe.each<Kind>(['single', 'guest'])('driver detail recovery, %s watcher (TG-170)', (kind) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T10:00:00Z'));
    useRideStore.setState(INITIAL, true);
    useAuthStore.setState({ user: { id: 'rider-1' } as never });
    getActiveRide.mockReset();
    getActiveRides.mockReset();
    getRideWithDriver.mockReset();
    callTimes = [];
    serverRide = makeRide();
    appStateListener = null;
  });
  afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

  const track = (impl: () => Promise<unknown>) => {
    getRideWithDriver.mockImplementation(() => { callTimes.push(Date.now()); return impl(); });
  };

  it('with no card, retries a throwing detail read on every tick without a limit', async () => {
    let fails = 12;
    track(async () => { if (fails-- > 0) throw NETWORK_ERROR; return full(serverRide); });
    const t0 = Date.now();
    start(kind);
    await settle();
    await vi.advanceTimersByTimeAsync(3_000 * 12);
    expect(plate()).toBe('A222222');
    // Every tick asked: no attempt limit, no foreground needed.
    expect(detailCallTimes(t0).length).toBeGreaterThanOrEqual(13);
  });

  it('with a partial card, retries after 3, 6, 12 then every 30 seconds, without a limit', async () => {
    track(async () => partial(serverRide));
    const t0 = Date.now();
    start(kind);
    await settle();
    expect(plate()).toBeNull();
    expect(useRideStore.getState().rideWithDriver?.driver_name).toBe('Carlos H.');
    await vi.advanceTimersByTimeAsync(150_000);
    expect(detailCallTimes(t0)).toEqual([0, 3_000, 9_000, 21_000, 51_000, 81_000, 111_000, 141_000]);
  });

  it('a secondary read failing beyond 21 s while status polls succeed recovers in the foreground', async () => {
    let partialFor = 40_000;
    const t0 = Date.now();
    track(async () => (Date.now() - t0 < partialFor ? partial(serverRide) : full(serverRide)));
    start(kind);
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(plate()).toBe('A222222');
    // The status poll never stopped.
    expect((kind === 'single' ? getActiveRide : getActiveRides).mock.calls.length).toBeGreaterThan(15);
    partialFor = 0;
  });

  it('coming to the foreground allows an immediate retry', async () => {
    track(async () => partial(serverRide));
    const t0 = Date.now();
    start(kind);
    await settle();
    await vi.advanceTimersByTimeAsync(4_000); // calls at 0 and 3 s; next due at 9 s
    track(async () => full(serverRide));
    appStateListener?.('active');
    await settle();
    expect(plate()).toBe('A222222');
    expect(callTimes.length).toBe(3);
    expect(callTimes[2]! - t0).toBe(4_000);
  });

  it('a new assignment resets the backoff and drops the old card', async () => {
    track(async () => partial(serverRide));
    start(kind);
    await settle();
    await vi.advanceTimersByTimeAsync(60_000); // well into the 30 s interval
    serverRide = makeRide({ driver_id: 'driver-2', vehicle_id: 'veh-2', updated_at: '2026-12-18T10:01:30Z', version: 7 });
    const reassignedAt = Date.now();
    callTimes = [];
    track(async () => partial(serverRide));
    await vi.advanceTimersByTimeAsync(3_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(useRideStore.getState().rideWithDriver?.driver_id).toBe('driver-2');
    // The new assignment was read at once and again 3 s later, not after 30 s.
    expect(callTimes.map((t) => t - reassignedAt).filter((t) => t <= 6_000).length).toBeGreaterThanOrEqual(2);
  });

  it('one request in flight: a slow detail read does not stack and the status keeps updating', async () => {
    let release!: (v: unknown) => void;
    getRideWithDriver.mockImplementation(() => { callTimes.push(Date.now()); return new Promise((r) => { release = r; }); });
    start(kind);
    await settle();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(callTimes.length).toBe(1);
    serverRide = makeRide({ status: 'driver_en_route', updated_at: '2026-12-18T10:00:05Z', version: 6 });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(useRideStore.getState().activeRide?.status).toBe('driver_en_route');
    release(full(makeRide())); // the late answer is about the older version
    await settle();
    expect(useRideStore.getState().rideWithDriver?.status ?? 'driver_en_route').toBe('driver_en_route');
  });

  it('a late result after switching account is discarded', async () => {
    let release!: (v: unknown) => void;
    getRideWithDriver.mockImplementation(() => new Promise((r) => { release = r; }));
    start(kind);
    await settle();
    useAuthStore.setState({ user: { id: 'rider-2' } as never });
    release(full(serverRide));
    await settle();
    expect(useRideStore.getState().rideWithDriver).toBeNull();
  });

  it('a late result after the session is gone is discarded, even before the store is reset', async () => {
    let release!: (v: unknown) => void;
    getRideWithDriver.mockImplementation(() => new Promise((r) => { release = r; }));
    start(kind);
    await settle();
    // The session ends while the read is in flight; the ride is still held until teardown.
    useAuthStore.setState({ user: null });
    expect(useRideStore.getState().activeRide?.id).toBe('ride-1');
    release(full(serverRide));
    await settle();
    expect(useRideStore.getState().rideWithDriver).toBeNull();
  });

  it('a late result about the old vehicle never shows after a vehicle change', async () => {
    let release!: (v: unknown) => void;
    getRideWithDriver.mockImplementation(() => new Promise((r) => { release = r; }));
    start(kind);
    await settle();
    serverRide = makeRide({ vehicle_id: null, updated_at: AT });
    useRideStore.setState({ activeRide: serverRide });
    release(full(makeRide()));
    await settle();
    expect(plate()).toBeNull();
  });

  it('a terminal ride stops the retries', async () => {
    track(async () => partial(serverRide));
    start(kind);
    await settle();
    await vi.advanceTimersByTimeAsync(4_000);
    const before = callTimes.length;
    // The server cancels the ride: the active list no longer has it, its exact read says canceled.
    serverRide = makeRide({ status: 'canceled', updated_at: '2026-12-18T10:00:05Z', version: 6 });
    getActiveRide.mockImplementation(async () => null);
    getActiveRides.mockImplementation(async () => []);
    await vi.advanceTimersByTimeAsync(120_000);
    // Only the final-state read that resolves the missing ride; no backoff retries afterwards.
    expect(callTimes.length - before).toBeLessThanOrEqual(1);
    expect(useRideStore.getState().activeRide).toBeNull();
  });
});
