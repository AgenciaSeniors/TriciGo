import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-90 review v4 (B4). Support may assign a ride booked for later before its search opens; if the
// driver gives it back (or goes silent) before then, it is 'searching' with the search closed again.
// The server's list of active rides no longer has it, and the plural watcher must drop it instead of
// keeping the old accepted copy forever. The real ride store runs; native modules and the network
// are mocked.

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(async () => 'id') }));
vi.mock('react-native-toast-message', () => ({ default: { show: vi.fn() } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) },
}));
vi.mock('@/hooks/rideStatusEffects', () => ({ fireRideStatusEffects: vi.fn() }));

const getActiveRides = vi.fn();
const getRideWithDriver = vi.fn();
vi.mock('@tricigo/api', () => ({
  rideService: {
    getActiveRides: (...a: unknown[]) => getActiveRides(...a),
    getRideWithDriver: (...a: unknown[]) => getRideWithDriver(...a),
    getRideById: vi.fn(async () => null),
    touchSearchingRide: vi.fn(async () => undefined),
  },
}));

import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { startGuestRideWatcher } from '../rideWatcher';
import type { Ride, User } from '@tricigo/types';

const INITIAL_AUTH = useAuthStore.getState();
const INITIAL_STATE = useRideStore.getState();

const ride = (over: Partial<Ride>): Ride => ({
  customer_id: 'rider-1', service_type: 'triciclo_basico', payment_method: 'cash', estimated_fare_cup: 1500,
  requester_rides_along: true, ...over,
} as unknown as Ride);

// Accepted early by support, two hours before its search opens.
const booking = ride({
  id: 'booking', status: 'accepted', driver_id: 'driver-1', version: 2, is_scheduled: true, scheduled_notified: false,
  scheduled_at: '2026-12-18T20:00:00Z',
});
// Given back: waiting for its time again.
const released = { ...booking, status: 'searching', driver_id: null, version: 3 } as unknown as Ride;
const other = ride({ id: 'now', status: 'in_progress', driver_id: 'driver-2', version: 5 });

async function settle() {
  for (let i = 0; i < 5; i += 1) await vi.advanceTimersByTimeAsync(0);
}

let stop: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T16:00:00Z'));
  useAuthStore.getState().setUser({ id: 'rider-1' } as User);
  useRideStore.setState(INITIAL_STATE, true);
  // The plural watcher runs with the rides followed by slot.
  useRideStore.setState({ trackingRideSlots: true });
  getActiveRides.mockReset();
  getRideWithDriver.mockReset();
});
afterEach(() => {
  stop?.();
  stop = null;
  useAuthStore.setState(INITIAL_AUTH, true);
  vi.useRealTimers();
});

describe('startGuestRideWatcher, a ride for later given back before its search opens', () => {
  it.each([['alone', [] as Ride[]], ['with another ride in progress', [other]]])(
    '%s: it leaves the active rides, the other ride stays', async (_case, others) => {
      const store = useRideStore.getState();
      store.replaceActiveRides(Object.fromEntries([booking, ...others].map((r) => [r.id, r])));
      store.selectRide('booking');
      getActiveRides.mockResolvedValue(others);
      getRideWithDriver.mockResolvedValue({ ...released });

      stop = startGuestRideWatcher('rider-1');
      await settle();

      const state = useRideStore.getState();
      expect(Object.keys(state.activeRidesById)).toEqual(others.map((r) => r.id));
      expect(state.activeRide?.id ?? null).toBe(others[0]?.id ?? null);
    });

  it('a failed exact read keeps it, as before', async () => {
    useRideStore.getState().replaceActiveRides({ booking });
    useRideStore.getState().selectRide('booking');
    getActiveRides.mockResolvedValue([]);
    getRideWithDriver.mockRejectedValue(new TypeError('Network request failed'));

    stop = startGuestRideWatcher('rider-1');
    await settle();

    expect(getRideWithDriver).toHaveBeenCalledWith(booking.id);
    expect(Object.keys(useRideStore.getState().activeRidesById)).toEqual(['booking']);
  });

  it('it comes back once its search really opens', async () => {
    useRideStore.getState().replaceActiveRides({ booking });
    useRideStore.getState().selectRide('booking');
    getActiveRides.mockResolvedValueOnce([]);
    getRideWithDriver.mockResolvedValue({ ...released });
    stop = startGuestRideWatcher('rider-1');
    await settle();
    expect(useRideStore.getState().activeRidesById.booking).toBeUndefined();

    const opened = { ...released, scheduled_notified: true, version: 4 } as unknown as Ride;
    getActiveRides.mockResolvedValue([opened]);
    await vi.advanceTimersByTimeAsync(25_000);
    await settle();
    expect(useRideStore.getState().activeRidesById.booking?.version).toBe(4);
  });
});
