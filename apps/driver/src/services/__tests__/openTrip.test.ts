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
import { forgetOpenTrip, getOpenTrip, rememberOpenTrip } from '../openTrip';

beforeEach(() => { store.clear(); });

describe('openTrip', () => {
  it('keeps the last trip opened, until the driver is told how that one ended', async () => {
    await rememberOpenTrip('driver-1', 'ride-1');
    await rememberOpenTrip('driver-1', 'ride-2');
    await forgetOpenTrip('driver-1', 'ride-1');
    expect(await getOpenTrip('driver-1')).toBe('ride-2');
    await forgetOpenTrip('driver-1', 'ride-2');
    expect(await getOpenTrip('driver-1')).toBeNull();
  });

  it('is of its account', async () => {
    await rememberOpenTrip('driver-1', 'ride-1');
    expect(await getOpenTrip('driver-2')).toBeNull();
    await forgetOpenTrip('driver-2', 'ride-1');
    expect(await getOpenTrip('driver-1')).toBe('ride-1');
  });

  it('a slow write does not land after what came later', async () => {
    let finish: () => void = () => {};
    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (k, v) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      store.set(k, v);
    });
    const slow = rememberOpenTrip('driver-1', 'ride-1');
    const told = forgetOpenTrip('driver-1', 'ride-1');
    await Promise.resolve();
    await Promise.resolve();
    finish();
    await Promise.all([slow, told]);
    expect(await getOpenTrip('driver-1')).toBeNull();
  });

  it('a phone that cannot read or write says there is none, and goes on', async () => {
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
    await expect(rememberOpenTrip('driver-1', 'ride-1')).resolves.toBeUndefined();
    vi.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('unreadable'));
    await expect(getOpenTrip('driver-1')).resolves.toBeNull();
    await rememberOpenTrip('driver-1', 'ride-2');
    expect(await getOpenTrip('driver-1')).toBe('ride-2');
  });
});
