import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-170 review B1: a failed read of a finished ride's driver card is retried by the poll, so the
// rating card gets driver_user_id without a foreground, a new selection or reopening the screen.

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
const fireRideStatusEffects = vi.fn();
vi.mock('@/hooks/rideStatusEffects', () => ({
  fireRideStatusEffects: (...a: unknown[]) => fireRideStatusEffects(...a),
}));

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

function done(id: string): Ride {
  return {
    id, customer_id: 'rider-1', status: 'completed', driver_id: `driver-${id}`, vehicle_id: `veh-${id}`,
    service_type: 'triciclo_basico', payment_method: 'cash', estimated_fare_cup: 1500, estimated_fare_trc: 1500,
    final_fare_cup: 1500, updated_at: AT, completed_at: AT, version: 9,
  } as unknown as Ride;
}
/** The same ride while the trip is still running, one version before it finished. */
function inProgress(ride: Ride): Ride {
  return {
    ...ride, status: 'in_progress', completed_at: null, final_fare_cup: null, version: 8,
    updated_at: '2026-12-18T09:50:00Z',
  } as unknown as Ride;
}
function card(ride: Ride) {
  return { ...ride, driver_user_id: `user-${ride.driver_id}`, driver_name: 'Ana A.', driver_avatar_url: null,
    vehicle_plate: 'A111111', vehicle_make: 'Lada' };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const shown = () => useRideStore.getState().rideWithDriver;
const canRate = () => !!shown()?.driver_user_id && shown()?.id === useRideStore.getState().activeRide?.id;

type Kind = 'single' | 'guest';
let stop: (() => void) | null = null;

function begin(kind: Kind, ride: Ride) {
  if (kind === 'single') {
    // getActiveRide never returns a finished ride (it filters by active statuses, review v6 B4):
    // the single watcher sees the trip in progress, then no active ride, then reads it by id.
    getActiveRide.mockResolvedValueOnce(inProgress(ride)).mockResolvedValue(null);
    stop = startRideWatcher('rider-1');
  } else {
    useRideStore.setState({ guestRidesEnabled: true });
    getActiveRides.mockResolvedValue([]);
    useRideStore.getState().queueRideReview(ride);
    useRideStore.getState().selectRide(ride.id);
    stop = startGuestRideWatcher('rider-1');
  }
}

describe.each<Kind>(['single', 'guest'])('finished ride card after a failed read, %s watcher (TG-170 B1)', (kind) => {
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

  it('the poll reads the card again once the network is back, on the backoff', async () => {
    const ride = done('ride-a');
    let fail = true;
    getRideWithDriver.mockImplementation(async () => { if (fail) throw NETWORK_ERROR; return card(ride); });
    begin(kind, ride);
    await settle();
    expect(getRideWithDriver).toHaveBeenCalledTimes(1);
    expect(canRate()).toBe(false);

    fail = false; // the network is back; no foreground, no new selection
    await vi.advanceTimersByTimeAsync(42_000);
    expect(shown()?.driver_user_id).toBe('user-driver-ride-a');
    expect(canRate()).toBe(true);
    expect(appStateListener).not.toBeNull(); // the watcher never got a foreground event

    // The card landed: no periodic reads after that.
    const reads = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(getRideWithDriver.mock.calls.length).toBe(reads);
  });

  it('a read that brings no card waits on the backoff, without a read per tick', async () => {
    const ride = done('ride-b');
    getRideWithDriver.mockResolvedValue(null);
    begin(kind, ride);
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    // 3, 6, 12, then every 30 s: a handful of reads in two minutes, never one per 3 s tick.
    expect(getRideWithDriver.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(getRideWithDriver.mock.calls.length).toBeLessThanOrEqual(8);
    expect(canRate()).toBe(false);
  });
});

// TG-170 review B1, second round: a key that already had a card landed (`done`) and then fails a read
// after the rider selects another review and comes back must still recover on the backoff.
describe('finished ride card after A, B, then a failed read back on A, guest watcher (TG-170 B1)', () => {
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

  it('the poll recovers the card of A once the network is back', async () => {
    const a = done('ride-a');
    const b = done('ride-b');
    let fail = false;
    getRideWithDriver.mockImplementation(async (id: string) => {
      if (fail) throw NETWORK_ERROR;
      return card(id === a.id ? a : b);
    });
    useRideStore.setState({ guestRidesEnabled: true });
    getActiveRides.mockResolvedValue([]);
    useRideStore.getState().queueRideReview(a);
    useRideStore.getState().queueRideReview(b);
    useRideStore.getState().selectRide(a.id);
    stop = startGuestRideWatcher('rider-1');
    await settle();
    expect(shown()?.id).toBe(a.id);
    expect(canRate()).toBe(true);

    useRideStore.getState().selectRide(b.id);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown()?.id).toBe(b.id);

    fail = true; // the read on coming back to A fails
    useRideStore.getState().selectRide(a.id);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(useRideStore.getState().activeRide?.id).toBe(a.id);
    expect(canRate()).toBe(false);
    const callsBeforeRecovery = getRideWithDriver.mock.calls.length;

    fail = false; // the network is back; no foreground, no new selection, no reopening
    await vi.advanceTimersByTimeAsync(126_000);
    expect(getRideWithDriver.mock.calls.length).toBeGreaterThan(callsBeforeRecovery);
    expect(shown()?.id).toBe(a.id);
    expect(shown()?.driver_user_id).toBe('user-driver-ride-a');
    expect(canRate()).toBe(true);
    expect(appStateListener).not.toBeNull();

    // Landed again: no periodic reads after that.
    const reads = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(getRideWithDriver.mock.calls.length).toBe(reads);
  });

  // Review v5, B1: the list read fails on coming back to A, so the detail read never starts and the
  // success A had before must not keep the poll from reading its card again.
  it('the poll recovers the card of A when the list read fails on coming back to it', async () => {
    const a = done('ride-a');
    const b = done('ride-b');
    getRideWithDriver.mockImplementation(async (id: string) => card(id === a.id ? a : b));
    useRideStore.setState({ guestRidesEnabled: true });
    getActiveRides.mockResolvedValue([]);
    useRideStore.getState().queueRideReview(a);
    useRideStore.getState().queueRideReview(b);
    useRideStore.getState().selectRide(a.id);
    stop = startGuestRideWatcher('rider-1');
    await settle();
    expect(canRate()).toBe(true);

    useRideStore.getState().selectRide(b.id);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown()?.id).toBe(b.id);

    getActiveRides.mockRejectedValueOnce(NETWORK_ERROR); // the list read on coming back to A fails
    useRideStore.getState().selectRide(a.id);
    await settle();
    expect(useRideStore.getState().activeRide?.id).toBe(a.id);
    expect(canRate()).toBe(false);

    // No foreground, no new selection: the next polls read A's card again.
    await vi.advanceTimersByTimeAsync(126_000);
    expect(shown()?.id).toBe(a.id);
    expect(shown()?.driver_user_id).toBe('user-driver-ride-a');
    expect(canRate()).toBe(true);
    expect(appStateListener).not.toBeNull();

    const reads = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(getRideWithDriver.mock.calls.length).toBe(reads);
  });
});

// Review v6, B4: the final read of a ride that left the active list fails on the network. The ride
// must stay pinned and the read be repeated, not cleared as if it were gone.
describe('final read of a ride that left the active list, single watcher (TG-170 B4)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    useRideStore.setState(INITIAL, true);
    useAuthStore.setState({ user: { id: 'rider-1' } as never });
    getActiveRide.mockReset();
    getActiveRides.mockReset();
    getRideWithDriver.mockReset();
    fireRideStatusEffects.mockReset();
    appStateListener = null;
  });
  afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

  it('a rejected final read keeps the ride and the next tick routes to the rating', async () => {
    const ride = done('ride-f');
    getActiveRide.mockResolvedValueOnce(inProgress(ride)).mockResolvedValue(null);
    getRideWithDriver
      .mockResolvedValueOnce(card(inProgress(ride))) // the driver card at startup
      .mockRejectedValueOnce(NETWORK_ERROR) // the first final read: no network
      .mockResolvedValue(card(ride)); // the network is back
    stop = startRideWatcher('rider-1');
    await settle();
    expect(useRideStore.getState().activeRide?.status).toBe('in_progress');

    await vi.advanceTimersByTimeAsync(3_000); // the final read fails
    expect(useRideStore.getState().activeRide?.id).toBe(ride.id);
    expect(useRideStore.getState().flowStep).not.toBe('idle');

    await vi.advanceTimersByTimeAsync(60_000); // no foreground, no reopening
    expect(useRideStore.getState().activeRide?.status).toBe('completed');
    expect(useRideStore.getState().flowStep).toBe('completed');
    expect(canRate()).toBe(true);
    expect(appStateListener).not.toBeNull();
    const completions = fireRideStatusEffects.mock.calls.filter(([, r]) => (r as Ride).status === 'completed');
    expect(completions).toHaveLength(1);
  });
});

// Review v6, B1: the first card of a finished ride comes back without the driver identity
// (driver_user_id null, 'driver' unresolved after a transient failure). Rating needs that id, so the
// card is read again on the backoff until it arrives, without selecting the ride again.
describe.each<Kind>(['single', 'guest'])('finished ride card with the driver identity pending, %s watcher (TG-170 B1 v6)', (kind) => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(AT));
    useRideStore.setState(INITIAL, true);
    useAuthStore.setState({ user: { id: 'rider-1' } as never });
    getActiveRide.mockReset();
    getActiveRides.mockReset();
    getRideWithDriver.mockReset();
    fireRideStatusEffects.mockReset();
    appStateListener = null;
  });
  afterEach(() => { stop?.(); stop = null; vi.useRealTimers(); });

  /** The answer after a transient failure of the driver lookup: no identity, 'driver' unresolved. */
  function pending(ride: Ride) {
    return { ...card(ride), driver_user_id: null, driver_name: null, detail_unresolved: ['driver', 'profile'] };
  }
  /**
   * The single watcher reads the in-progress card at startup, also without the identity (an id read
   * there would be kept by the same-key merge); every later read is the finished ride's.
   */
  function answers(ride: Ride, finished: () => unknown) {
    getRideWithDriver.mockImplementation(async () =>
      (kind === 'single' && getRideWithDriver.mock.calls.length === 1 ? pending(inProgress(ride)) : finished()));
  }

  it('the identity is read again until it comes back, then never again', async () => {
    const ride = done('ride-p');
    let full = false;
    answers(ride, () => (full ? card(ride) : pending(ride)));
    begin(kind, ride);
    await vi.advanceTimersByTimeAsync(kind === 'single' ? 3_000 : 0);
    expect(useRideStore.getState().activeRide?.status).toBe('completed');
    expect(shown()?.id).toBe(ride.id);
    expect(canRate()).toBe(false);

    full = true; // the network is back; no foreground, no new selection
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown()?.driver_user_id).toBe('user-driver-ride-p');
    expect(canRate()).toBe(true);
    expect(appStateListener).not.toBeNull();

    const reads = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(getRideWithDriver.mock.calls.length).toBe(reads);
  });

  it('a definitive answer without the identity stops the reads', async () => {
    const ride = done('ride-q');
    answers(ride, () => ({ ...card(ride), driver_user_id: null, driver_name: null })); // no detail_unresolved
    begin(kind, ride);
    await vi.advanceTimersByTimeAsync(kind === 'single' ? 3_000 : 0);
    expect(useRideStore.getState().activeRide?.status).toBe('completed');
    const reads = getRideWithDriver.mock.calls.length;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(getRideWithDriver.mock.calls.length).toBe(reads);
  });
});
