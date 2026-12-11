import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => store.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
    removeItem: vi.fn(async (k: string) => { store.delete(k); }),
  },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetOpenTrip, getOpenTrips, rememberOpenTrip } from '../openTrip';

const ids = async (driverId: string) => (await getOpenTrips(driverId)).map((t) => t.rideId);

beforeEach(() => { store.clear(); });

describe('openTrip', () => {
  it('keeps every trip until the driver has seen how that one ended, the oldest first', async () => {
    await rememberOpenTrip('driver-1', 'ride-1');
    await rememberOpenTrip('driver-1', 'ride-2');
    expect(await getOpenTrips('driver-1')).toEqual([{ rideId: 'ride-1', replaced: true }, { rideId: 'ride-2' }]);
    await forgetOpenTrip('driver-1', 'ride-2');
    expect(await getOpenTrips('driver-1')).toEqual([{ rideId: 'ride-1', replaced: true }]);
    await forgetOpenTrip('driver-1', 'ride-1');
    expect(await getOpenTrips('driver-1')).toEqual([]);
    expect(store.size).toBe(0);
  });

  it('a trip that comes back on screen is the current one again, once in the list', async () => {
    await rememberOpenTrip('driver-1', 'ride-1');
    await rememberOpenTrip('driver-1', 'ride-2');
    await rememberOpenTrip('driver-1', 'ride-1');
    expect(await getOpenTrips('driver-1')).toEqual([{ rideId: 'ride-2', replaced: true }, { rideId: 'ride-1' }]);
  });

  it('is of its account', async () => {
    await rememberOpenTrip('driver-1', 'ride-1');
    expect(await ids('driver-2')).toEqual([]);
    await forgetOpenTrip('driver-2', 'ride-1');
    await rememberOpenTrip('driver-2', 'ride-2');
    expect(await getOpenTrips('driver-1')).toEqual([{ rideId: 'ride-1' }]);
  });

  it('a slow write does not land after what came later', async () => {
    let finish: (() => void) | null = null;
    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (k, v) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      store.set(k, v);
    });
    const slow = rememberOpenTrip('driver-1', 'ride-1');
    const seen = forgetOpenTrip('driver-1', 'ride-1');
    await vi.waitFor(() => expect(finish).not.toBeNull());
    finish!();
    await Promise.all([slow, seen]);
    expect(await ids('driver-1')).toEqual([]);
  });

  it('an entry it cannot read counts as none', async () => {
    await rememberOpenTrip('driver-1', 'ride-1');
    const [key] = [...store.keys()];
    store.set(key!, '{not json');
    expect(await ids('driver-1')).toEqual([]);
    store.set(key!, JSON.stringify([{ other: 1 }, null, { rideId: 'ride-9' }]));
    expect(await ids('driver-1')).toEqual(['ride-9']);
  });

  it('a phone that cannot read or write says there is none, and goes on', async () => {
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
    await expect(rememberOpenTrip('driver-1', 'ride-1')).resolves.toBeUndefined();
    vi.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('unreadable'));
    await expect(getOpenTrips('driver-1')).resolves.toEqual([]);
    await rememberOpenTrip('driver-1', 'ride-2');
    expect(await ids('driver-1')).toEqual(['ride-2']);
  });
});
