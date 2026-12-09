// ============================================================
// TriciGo driver — the position sent the moment the driver goes online (TG-77)
//
// On iOS, getCurrentPositionAsync rejects at once with kCLErrorDomain Code=0 while
// CoreLocation warms up, and the cached position is empty right after launch. One
// call was not enough: the driver stayed "En línea" with no position on the server.
// ============================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const getCurrentPositionAsync = vi.fn();
const getLastKnownPositionAsync = vi.fn();
vi.mock('expo-location', () => ({
  getCurrentPositionAsync: (...a: unknown[]) => getCurrentPositionAsync(...a),
  getLastKnownPositionAsync: (...a: unknown[]) => getLastKnownPositionAsync(...a),
  Accuracy: { Lowest: 1, Balanced: 3 },
}));

import { acquireCurrentPosition } from '../currentPosition';

const CAPITOLIO = { coords: { latitude: 23.1352, longitude: -82.3597, heading: null }, timestamp: 1 };
const CACHED = { coords: { latitude: 23.14, longitude: -82.36, heading: null }, timestamp: 0 };
const UNKNOWN = Object.assign(new Error('The operation couldn’t be completed. (kCLErrorDomain error 0.)'), {
  code: 'ERR_LOCATION_UNAVAILABLE',
});

beforeEach(() => {
  vi.useFakeTimers();
  getCurrentPositionAsync.mockReset();
  getLastKnownPositionAsync.mockReset();
  getLastKnownPositionAsync.mockResolvedValue(null);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('acquireCurrentPosition', () => {
  it('tries again after iOS answers "location unknown", instead of giving up', async () => {
    getCurrentPositionAsync
      .mockRejectedValueOnce(UNKNOWN)
      .mockRejectedValueOnce(UNKNOWN)
      .mockResolvedValueOnce(CAPITOLIO);

    const result = acquireCurrentPosition();
    await vi.runAllTimersAsync();

    expect(await result).toBe(CAPITOLIO);
    expect(getCurrentPositionAsync).toHaveBeenCalledTimes(3);
    expect(getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('does not wait forever for a call that never answers (Android without a fix)', async () => {
    getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
    getLastKnownPositionAsync.mockResolvedValue(CACHED);

    const result = acquireCurrentPosition({ attempts: 2, attemptTimeoutMs: 5_000 });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await result).toBe(CACHED);
    expect(getCurrentPositionAsync).toHaveBeenCalledTimes(2);
  });

  it('falls back to the last known position', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockResolvedValue(CACHED);

    const result = acquireCurrentPosition();
    await vi.runAllTimersAsync();

    expect(await result).toBe(CACHED);
    expect(getLastKnownPositionAsync).toHaveBeenCalledWith(
      expect.objectContaining({ maxAge: 60 * 60 * 1000 }),
    );
  });

  it('returns null, without throwing, when there is no position at all', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockRejectedValue(new Error('no cache'));

    const result = acquireCurrentPosition();
    await vi.runAllTimersAsync();

    expect(await result).toBeNull();
  });

  it('stops trying once the driver went offline', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    let offline = false;

    const result = acquireCurrentPosition({ isCancelled: () => offline });
    await vi.advanceTimersByTimeAsync(0);
    offline = true;
    await vi.runAllTimersAsync();

    expect(await result).toBeNull();
    expect(getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    expect(getLastKnownPositionAsync).not.toHaveBeenCalled();
  });
});
