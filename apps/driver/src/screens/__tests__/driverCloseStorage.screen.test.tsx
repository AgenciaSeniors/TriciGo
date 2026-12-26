import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { advance, flush } from '@tricigo/screen-test/dom';
import { executeOrQueue, getPendingMutations, initOfflineQueue, registerAllOfflineMutations, registerOfflineMutation, setOnlineStatus } from '@tricigo/api';
vi.mock('@react-native-community/netinfo', () => ({ default: { configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => vi.fn()) } }));
import { createDriverQueueStorage } from '@/services/driverQueueStorage';
import { __forgetPendingRideCloses, getPendingRideCloses, loadPendingRideCloses, closeStorageReady, savePendingRideClose, clearPendingRideClose } from '@/services/pendingRideClose';

const DRIVER = '22222222-2222-4222-8222-222222222222';
const RIDE = '33333333-3333-4333-8333-333333333333';
const QUEUE = '@tricigo/offline-queue';
const legacy = { id: 'old-completion', action: 'ride.complete', params: [{ driverId: DRIVER, rideId: RIDE, actualDistanceM: 2500, actualDurationS: 600 }], timestamp: 1, retries: 0 };
/** Everything this phone has written, in any key. */
const written = async () => (await AsyncStorage.multiGet(await AsyncStorage.getAllKeys())).flat().join('\n');
const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };

beforeEach(() => { __forgetPendingRideCloses(); setOnlineStatus(false); vi.restoreAllMocks(); });

describe('driver storage quarantines legacy payments before queue bootstrap', () => {
  it('cold starts online without replaying a payment, while unrelated handlers still run', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/rpc/', () => json({ final_fare_cup: 2600 }));
    const other = vi.fn(async () => {});
    registerAllOfflineMutations();
    registerOfflineMutation('test.unrelated', other);
    await AsyncStorage.setItem(QUEUE, JSON.stringify([legacy, { ...legacy, id: 'other', action: 'test.unrelated', params: [] }]));
    await initOfflineQueue(createDriverQueueStorage());
    setOnlineStatus(true);
    await settle();
    expect(backend.requests.filter((r) => r.path.includes('complete_ride_and_pay'))).toHaveLength(0);
    expect(other).toHaveBeenCalledTimes(1);
    expect(getPendingMutations()).toEqual([]);
    expect(getPendingRideCloses(DRIVER)).toEqual([{
      driverId: DRIVER, rideId: RIDE, attemptId: 'legacy:old-completion', path: 'regular',
      fromStatus: 'arrived_at_destination', phase: 'checking',
    }]);
    expect(await written()).not.toContain('ride.complete');
  });

  it('a failed conversion survives an unrelated queue save and restart, and never reaches the replay list', async () => {
    await AsyncStorage.setItem(QUEUE, JSON.stringify([legacy]));
    const write = AsyncStorage.setItem.bind(AsyncStorage);
    vi.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key, value) => {
      if (key.startsWith('@tricigo/pending-ride-close:')) throw new Error('Storage full');
      return write(key, value);
    });
    registerOfflineMutation('test.unrelated', async () => {});
    await initOfflineQueue(createDriverQueueStorage());
    expect(getPendingMutations()).toEqual([]);
    expect(closeStorageReady(DRIVER)).toBe(false);
    await executeOrQueue('test.unrelated', 'synthetic');
    expect(JSON.parse((await AsyncStorage.getItem(QUEUE))!)).toContainEqual(legacy);
    __forgetPendingRideCloses();
    await initOfflineQueue(createDriverQueueStorage());
    expect(getPendingMutations().map((m) => m.action)).toEqual(['test.unrelated']);
    expect(JSON.parse((await AsyncStorage.getItem(QUEUE))!)).toContainEqual(legacy);
    vi.restoreAllMocks();
    __forgetPendingRideCloses();
    await initOfflineQueue(createDriverQueueStorage());
    await loadPendingRideCloses(DRIVER);
    expect(getPendingRideCloses(DRIVER)).toHaveLength(1);
    expect(await written()).not.toContain('ride.complete');
  });

  it('deduplicates the original driver and ride without exposing it to the signed in account', async () => {
    await AsyncStorage.setItem(QUEUE, JSON.stringify([legacy, { ...legacy, id: 'duplicate' }]));
    await initOfflineQueue(createDriverQueueStorage());
    expect(getPendingRideCloses(DRIVER)).toHaveLength(1);
    await loadPendingRideCloses('55555555-5555-4555-8555-555555555555');
    expect(getPendingRideCloses('55555555-5555-4555-8555-555555555555')).toEqual([]);
    expect(getPendingMutations()).toEqual([]);
  });
});

// Codex, offline-one-queue-v5, B1: reading the list used to write it too, so a phone without room
// opened with an empty queue, and the next ticket was written over the ones it had.
describe('a driver phone without room at the start', () => {
  const ticket = { id: 'kept-1', action: 'test.unrelated', params: ['uno'], timestamp: 1, retries: 0 };
  const params = () => getPendingMutations().map((m) => m.params[0]).sort();

  it.each([['with a payment to convert', [ticket, legacy]], ['with nothing to convert', [ticket]]])('keeps the ticket it had, and the next one, %s', async (_what, entries) => {
    registerOfflineMutation('test.unrelated', async () => {});
    await AsyncStorage.setItem(QUEUE, JSON.stringify(entries));
    vi.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('database or disk is full'));
    await initOfflineQueue(createDriverQueueStorage());
    vi.restoreAllMocks();
    await executeOrQueue('test.unrelated', 'dos');

    __forgetPendingRideCloses();
    await initOfflineQueue(createDriverQueueStorage());
    expect(params()).toEqual(['dos', 'uno']);
    await initOfflineQueue(createDriverQueueStorage());
    expect(params()).toEqual(['dos', 'uno']);
    await loadPendingRideCloses(DRIVER);
    expect(getPendingRideCloses(DRIVER)).toHaveLength(entries.length - 1);
    expect(await written()).not.toContain('ride.complete');
  });

  it.each([['cut', '[{"id":'], ['not a list', '{}']])('lets trips close again after the next save when the list is unreadable: %s', async (_what, raw) => {
    registerOfflineMutation('test.unrelated', async () => {});
    await AsyncStorage.setItem(QUEUE, raw);
    await initOfflineQueue(createDriverQueueStorage());
    await loadPendingRideCloses(DRIVER);
    expect(closeStorageReady(DRIVER)).toBe(false);
    await executeOrQueue('test.unrelated', 'uno');
    await settle();
    expect(closeStorageReady(DRIVER)).toBe(true);
    __forgetPendingRideCloses();
    await initOfflineQueue(createDriverQueueStorage());
    await loadPendingRideCloses(DRIVER);
    expect(closeStorageReady(DRIVER)).toBe(true);
    expect(params()).toEqual(['uno']);
  });

  it('keeps the payment next to an entry that says nothing', async () => {
    await AsyncStorage.setItem(QUEUE, JSON.stringify([null, legacy]));
    await initOfflineQueue(createDriverQueueStorage());
    expect(getPendingRideCloses(DRIVER)).toHaveLength(1);
    expect(closeStorageReady(DRIVER)).toBe(true);
  });

  it('converts an old payment at the next save when its check could not be stored at the start', async () => {
    registerOfflineMutation('test.unrelated', async () => {});
    await AsyncStorage.setItem(QUEUE, JSON.stringify([legacy]));
    const write = AsyncStorage.setItem.bind(AsyncStorage);
    const spy = vi.spyOn(AsyncStorage, 'setItem').mockImplementation((key, value) =>
      (key.startsWith('@tricigo/pending-ride-close:') ? Promise.reject(new Error('Storage full')) : write(key, value)));
    await initOfflineQueue(createDriverQueueStorage());
    expect(await AsyncStorage.getItem(`@tricigo/pending-ride-close:${DRIVER}`)).toBeNull();
    spy.mockRestore();
    await executeOrQueue('test.unrelated', 'uno');
    await settle();
    expect(await AsyncStorage.getItem(`@tricigo/pending-ride-close:${DRIVER}`)).toContain(RIDE);
    expect(await AsyncStorage.getItem(QUEUE)).not.toContain('ride.complete');
  });

  it('does not write anything when there is nothing old to move', async () => {
    const write = vi.spyOn(AsyncStorage, 'setItem');
    await initOfflineQueue(createDriverQueueStorage());
    expect(write).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('close persistence preserves matching attempts and unrelated work', () => {
  it('keeps separate unresolved rides and rejects a late phase update or removal from another attempt', async () => {
    const first = { driverId: DRIVER, rideId: RIDE, attemptId: 'first', path: 'regular' as const, fromStatus: 'arrived_at_destination' as const, phase: 'checking' as const };
    const newer = { ...first, attemptId: 'newer' };
    expect(await savePendingRideClose(first, null)).toBe(true);
    expect(await savePendingRideClose(newer, first.attemptId)).toBe(true);
    expect(await savePendingRideClose({ ...first, phase: 'awaiting_rider' }, first.attemptId)).toBe(false);
    expect(await clearPendingRideClose(first)).toBe(false);
    expect(await savePendingRideClose({ ...first, rideId: '55555555-5555-4555-8555-555555555555', attemptId: 'other-ride' }, null)).toBe(true);
    __forgetPendingRideCloses();
    await loadPendingRideCloses(DRIVER);
    expect(getPendingRideCloses(DRIVER).map((m) => m.attemptId)).toEqual(['newer', 'other-ride']);
    expect(await AsyncStorage.getItem(`@tricigo/pending-ride-close:${DRIVER}`)).not.toContain('actualDistanceM');
  });

  it('a conversion storage error does not prevent an unrelated queued handler from running', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/rpc/', () => json(null));
    const other = vi.fn(async () => {});
    registerOfflineMutation('test.unrelated', other);
    await AsyncStorage.setItem(QUEUE, JSON.stringify([legacy, { ...legacy, id: 'other', action: 'test.unrelated', params: [] }]));
    const write = AsyncStorage.setItem.bind(AsyncStorage);
    vi.spyOn(AsyncStorage, 'setItem').mockImplementation((key, value) => key.startsWith('@tricigo/pending-ride-close:') ? Promise.reject(new Error('Storage full')) : write(key, value));
    await initOfflineQueue(createDriverQueueStorage());
    setOnlineStatus(true);
    await settle();
    expect(other).toHaveBeenCalledTimes(1);
    expect(backend.requests.filter((r) => r.path.includes('complete_ride_and_pay'))).toHaveLength(0);
    expect(JSON.parse((await AsyncStorage.getItem(QUEUE))!)).toContainEqual(legacy);
    vi.restoreAllMocks();
  });
});

it('retires a late-converted source before clearing its check so restart cannot recreate a dismissed outcome', async () => {
  vi.useFakeTimers();
  const write = AsyncStorage.setItem.bind(AsyncStorage);
  let release: () => void = () => {};
  await AsyncStorage.setItem(QUEUE, JSON.stringify([legacy]));
  vi.spyOn(AsyncStorage, 'setItem').mockImplementationOnce((key, value) => new Promise<void>((resolve) => {
    release = () => { void write(key, value).then(resolve); };
  }));
  const boot = initOfflineQueue(createDriverQueueStorage());
  await settle();
  await advance(2001);
  await boot;
  expect(JSON.parse((await AsyncStorage.getItem(QUEUE))!)).toContainEqual(legacy);
  release();
  await settle();
  const marker = getPendingRideCloses(DRIVER)[0]!;
  expect(await clearPendingRideClose(marker)).toBe(true);
  expect(await written()).not.toContain('ride.complete');
  __forgetPendingRideCloses();
  await initOfflineQueue(createDriverQueueStorage());
  await loadPendingRideCloses(DRIVER);
  expect(getPendingRideCloses(DRIVER)).toEqual([]);
  vi.restoreAllMocks();
  vi.useRealTimers();
});
