import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mocked with a factory so the real React Native module is never loaded.
const store = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
    removeItem: vi.fn(async (k: string) => { store.delete(k); }),
  },
}));

import {
  clearPendingTripStep,
  getPendingTripStep,
  lastTripStepSendAt,
  loadPendingTripStep,
  markTripStepSent,
  setPendingTripStep,
  __forgetPendingTripStepInMemory,
  __resetPendingTripStep,
} from '../pendingTripStep';

const KEY = '@tricigo/pending-trip-step';
const DRIVER = 'driver-1';

beforeEach(async () => {
  vi.useRealTimers();
  await __resetPendingTripStep();
  store.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('pendingTripStep', () => {
  it('keeps the step across a restart of the app', async () => {
    setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'arrived_at_pickup' });
    await __forgetPendingTripStepInMemory();
    expect(getPendingTripStep(DRIVER)).toBeNull();

    await loadPendingTripStep();

    expect(getPendingTripStep(DRIVER)).toMatchObject({ rideId: 'ride-1', fromStatus: 'arrived_at_pickup' });
  });

  it('clearing it also clears what a restart would read', async () => {
    setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'arrived_at_pickup' });
    clearPendingTripStep();
    await __forgetPendingTripStepInMemory();
    await loadPendingTripStep();

    expect(getPendingTripStep(DRIVER)).toBeNull();
    expect(store.has(KEY)).toBe(false);
  });

  it('is not given to another driver, and is dropped', async () => {
    setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'driver_en_route' });

    expect(getPendingTripStep('driver-2')).toBeNull();
    expect(getPendingTripStep(DRIVER)).toBeNull();
  });

  it('drops a step older than 12 hours', async () => {
    store.set(KEY, JSON.stringify({
      driverId: DRIVER, rideId: 'ride-1', fromStatus: 'in_progress', at: Date.now() - 13 * 60 * 60 * 1000,
    }));
    await loadPendingTripStep();

    expect(getPendingTripStep(DRIVER)).toBeNull();
    await __forgetPendingTripStepInMemory();
    expect(store.has(KEY)).toBe(false);
  });

  it('ignores an entry it cannot read', async () => {
    store.set(KEY, '{not json');
    await loadPendingTripStep();
    expect(getPendingTripStep(DRIVER)).toBeNull();

    store.set(KEY, JSON.stringify({ rideId: 'ride-1' }));
    await __forgetPendingTripStepInMemory();
    await loadPendingTripStep();
    expect(getPendingTripStep(DRIVER)).toBeNull();
  });

  it('a tap of this run wins over the step a previous run left', async () => {
    store.set(KEY, JSON.stringify({ driverId: DRIVER, rideId: 'old', fromStatus: 'accepted', at: Date.now() }));
    const load = loadPendingTripStep();
    setPendingTripStep({ driverId: DRIVER, rideId: 'new', fromStatus: 'driver_en_route' });
    await load;

    expect(getPendingTripStep(DRIVER)?.rideId).toBe('new');
  });

  it('remembers when the step was last sent, shared by every screen', () => {
    expect(lastTripStepSendAt()).toBe(0);
    setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'accepted' });
    const afterTap = lastTripStepSendAt();
    expect(afterTap).toBeGreaterThan(0);
    markTripStepSent();
    expect(lastTripStepSendAt()).toBeGreaterThanOrEqual(afterTap);
  });

  it('clears only the step of the ride and status it is asked to', () => {
    setPendingTripStep({ driverId: DRIVER, rideId: 'ride-b', fromStatus: 'arrived_at_pickup' });
    clearPendingTripStep({ rideId: 'ride-a', fromStatus: 'driver_en_route' });
    clearPendingTripStep({ rideId: 'ride-b', fromStatus: 'driver_en_route' });
    expect(getPendingTripStep(DRIVER)?.rideId).toBe('ride-b');

    clearPendingTripStep({ rideId: 'ride-b', fromStatus: 'arrived_at_pickup' });
    expect(getPendingTripStep(DRIVER)).toBeNull();
  });
});
