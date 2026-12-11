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

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  allowUnsavedTripStep,
  canSendPendingTripStep,
  clearPendingTripStep,
  getPendingTripStep,
  lastTripStepSendAt,
  loadPendingTripStep,
  markTripStepSent,
  savePendingTripStep,
  setPendingTripStep,
  __forgetPendingTripStepInMemory,
  __resetPendingTripStep,
} from '../pendingTripStep';

const DRIVER = 'driver-1';
const OTHER = 'driver-2';
const KEY = `@tricigo/pending-trip-step:${DRIVER}`;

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
    await setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'arrived_at_pickup' }).stored;
    __forgetPendingTripStepInMemory();
    expect(getPendingTripStep(DRIVER)).toBeNull();

    await loadPendingTripStep(DRIVER);

    expect(getPendingTripStep(DRIVER)).toMatchObject({ rideId: 'ride-1', fromStatus: 'arrived_at_pickup' });
  });

  it('clearing it also clears what a restart would read', async () => {
    await setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'arrived_at_pickup' }).stored;
    expect(store.has(KEY)).toBe(true);
    clearPendingTripStep(DRIVER);
    await vi.waitFor(() => expect(store.has(KEY)).toBe(false));
    __forgetPendingTripStepInMemory();
    await loadPendingTripStep(DRIVER);

    expect(getPendingTripStep(DRIVER)).toBeNull();
  });

  it('is of its account: another driver does not get it, hold it or drop it, in memory or on the phone', async () => {
    // The write of the first driver is stuck: it does not hold the second one's.
    let finish: () => void = () => {};
    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (k, v) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      store.set(k, v);
    });
    const mine = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'driver_en_route' });
    await Promise.resolve();
    expect(getPendingTripStep(OTHER)).toBeNull();
    const theirs = setPendingTripStep({ driverId: OTHER, rideId: 'ride-2', fromStatus: 'accepted' });
    await expect(theirs.stored).resolves.toBe(true);

    clearPendingTripStep(OTHER, mine.id);
    expect(canSendPendingTripStep(OTHER, mine.id)).toBe(false);
    finish();
    await expect(mine.stored).resolves.toBe(true);
    __forgetPendingTripStepInMemory();
    await Promise.all([loadPendingTripStep(DRIVER), loadPendingTripStep(OTHER)]);
    expect(getPendingTripStep(DRIVER)?.id).toBe(mine.id);
    expect(getPendingTripStep(OTHER)?.id).toBe(theirs.id);
    clearPendingTripStep(OTHER);
    expect(getPendingTripStep(DRIVER)?.id).toBe(mine.id);
  });

  it('drops a step older than 12 hours', async () => {
    store.set(KEY, JSON.stringify({
      id: 'old', driverId: DRIVER, rideId: 'ride-1', fromStatus: 'in_progress', at: Date.now() - 13 * 60 * 60 * 1000,
    }));
    await loadPendingTripStep(DRIVER);

    expect(getPendingTripStep(DRIVER)).toBeNull();
    await vi.waitFor(() => expect(store.has(KEY)).toBe(false));
  });

  it('ignores an entry it cannot read', async () => {
    store.set(KEY, '{not json');
    await loadPendingTripStep(DRIVER);
    expect(getPendingTripStep(DRIVER)).toBeNull();

    store.set(KEY, JSON.stringify({ rideId: 'ride-1' }));
    __forgetPendingTripStepInMemory();
    await loadPendingTripStep(DRIVER);
    expect(getPendingTripStep(DRIVER)).toBeNull();
  });

  it('a tap of this run wins over the step a previous run left', async () => {
    store.set(KEY, JSON.stringify({ id: 'old', driverId: DRIVER, rideId: 'old', fromStatus: 'accepted', at: Date.now() }));
    const load = loadPendingTripStep(DRIVER);
    setPendingTripStep({ driverId: DRIVER, rideId: 'new', fromStatus: 'driver_en_route' });
    await load;

    expect(getPendingTripStep(DRIVER)?.rideId).toBe('new');
  });

  it('remembers when the step was last sent, shared by every screen; keeping it is not sending it', () => {
    setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'accepted' });
    expect(lastTripStepSendAt(DRIVER)).toBe(0);
    markTripStepSent(DRIVER);
    expect(lastTripStepSendAt(DRIVER)).toBeGreaterThan(0);
  });

  it('each tap is a step of its own: only its id clears it, also on the same ride and status', () => {
    const first = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-a', fromStatus: 'accepted' });
    const second = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-a', fromStatus: 'accepted' });
    expect(second.id).not.toBe(first.id);

    clearPendingTripStep(DRIVER, first.id);
    expect(getPendingTripStep(DRIVER)?.id).toBe(second.id);
    clearPendingTripStep(DRIVER, second.id);
    expect(getPendingTripStep(DRIVER)).toBeNull();
  });

  it('says when the step is on the phone: a process that dies before has nothing, after has it', async () => {
    let finish: () => void = () => {};
    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (k, v) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      store.set(k, v);
    });
    const step = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'accepted' });
    let stored: boolean | null = null;
    void step.stored.then((v) => { stored = v; });
    await Promise.resolve();
    expect(stored).toBeNull();
    expect(store.has(KEY)).toBe(false);

    finish();
    await expect(step.stored).resolves.toBe(true);
    __forgetPendingTripStepInMemory();
    await loadPendingTripStep(DRIVER);
    expect(getPendingTripStep(DRIVER)?.id).toBe(step.id);
    // Read from the phone: it can go out.
    expect(canSendPendingTripStep(DRIVER, step.id)).toBe(true);
  });

  it('cannot go out until it is on the phone; saving it again later lets it', async () => {
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
    const step = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'accepted' });
    expect(canSendPendingTripStep(DRIVER, step.id)).toBe(false);
    // A write is running: no second one is started.
    await expect(savePendingTripStep(DRIVER)).resolves.toBe(false);
    await expect(step.stored).resolves.toBe(false);
    expect(getPendingTripStep(DRIVER)?.id).toBe(step.id);
    expect(canSendPendingTripStep(DRIVER, step.id)).toBe(false);

    await Promise.resolve();
    await expect(savePendingTripStep(DRIVER)).resolves.toBe(true);
    expect(canSendPendingTripStep(DRIVER, step.id)).toBe(true);
  });

  it('the driver can let one step go without saving, only that one', async () => {
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce(new Error('disk full'));
    const first = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'accepted' });
    await first.stored;
    allowUnsavedTripStep(DRIVER, first.id);
    expect(canSendPendingTripStep(DRIVER, first.id)).toBe(true);

    const second = setPendingTripStep({ driverId: DRIVER, rideId: 'ride-1', fromStatus: 'accepted' });
    await second.stored;
    allowUnsavedTripStep(DRIVER, first.id);
    expect(canSendPendingTripStep(DRIVER, second.id)).toBe(false);
    expect(canSendPendingTripStep(DRIVER, first.id)).toBe(false);
  });
});
