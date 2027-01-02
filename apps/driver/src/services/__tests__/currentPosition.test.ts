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

import { acquireCurrentPosition, acquirePosition } from '../currentPosition';
import { __resetSettingsDialogForTests, takeSettingsDialogTurn } from '../locationSettingsDialog';

const CAPITOLIO = { coords: { latitude: 23.1352, longitude: -82.3597, heading: null }, timestamp: 1 };
const CACHED = { coords: { latitude: 23.14, longitude: -82.36, heading: null }, timestamp: 0 };
const UNKNOWN = Object.assign(new Error('The operation couldn’t be completed. (kCLErrorDomain error 0.)'), {
  code: 'ERR_LOCATION_UNAVAILABLE',
});

beforeEach(() => {
  __resetSettingsDialogForTests();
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

describe('location settings dialog during acquisition (TG-161)', () => {
  it('keeps the dialog off across all three attempts once the turn is used', async () => {
    takeSettingsDialogTurn();
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);

    const result = acquirePosition();
    await vi.runAllTimersAsync();

    expect(await result).toBeNull();
    expect(getCurrentPositionAsync.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [{ accuracy: 3, mayShowUserSettingsDialog: false }]),
    );
  });

  it('gets a GPS fix immediately after a refusal within the only attempt', async () => {
    getCurrentPositionAsync
      .mockRejectedValueOnce({ code: 'ERR_LOCATION_SETTINGS_UNSATISFIED' })
      .mockResolvedValueOnce(CAPITOLIO);

    const result = acquirePosition({ attempts: 1 });
    await vi.advanceTimersByTimeAsync(0);

    expect(getCurrentPositionAsync.mock.calls).toEqual([
      [{ accuracy: 3, mayShowUserSettingsDialog: true }],
      [{ accuracy: 3, mayShowUserSettingsDialog: false }],
    ]);
    expect(await result).toEqual({ location: CAPITOLIO, source: 'current' });
    expect(getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('keeps the GPS fallback within the same attempt timeout', async () => {
    getCurrentPositionAsync
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        setTimeout(() => reject({ code: 'ERR_LOCATION_SETTINGS_UNSATISFIED' }), 8_000);
      }))
      .mockReturnValueOnce(new Promise(() => {}));
    getLastKnownPositionAsync.mockResolvedValue(CACHED);

    const result = acquirePosition({ attempts: 1 });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getCurrentPositionAsync).toHaveBeenNthCalledWith(2, {
      accuracy: 3,
      mayShowUserSettingsDialog: false,
    });
    expect(getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
    expect(await result).toEqual({ location: CACHED, source: 'last_known' });
  });

  it('keeps the usual delay before retrying an unrelated location error', async () => {
    getCurrentPositionAsync.mockRejectedValueOnce(UNKNOWN).mockResolvedValueOnce(CAPITOLIO);

    const result = acquirePosition();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(getCurrentPositionAsync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(getCurrentPositionAsync).toHaveBeenNthCalledWith(2, {
      accuracy: 3,
      mayShowUserSettingsDialog: false,
    });
    expect(await result).toEqual({ location: CAPITOLIO, source: 'current' });
  });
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

// TG-77 (cross-review): the hook decides between this position and the watcher's by where it came
// from, not by the phone's fix timestamp (a cached fix can be dated in the future).
describe('acquirePosition', () => {
  it('says the position is current when getCurrentPositionAsync answered', async () => {
    getCurrentPositionAsync.mockResolvedValueOnce(CAPITOLIO);

    const result = acquirePosition();
    await vi.runAllTimersAsync();

    expect(await result).toEqual({ location: CAPITOLIO, source: 'current' });
  });

  it('says the position is the last known one when it fell back to the cache', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockResolvedValue(CACHED);

    const result = acquirePosition();
    await vi.runAllTimersAsync();

    expect(await result).toEqual({ location: CACHED, source: 'last_known' });
  });

  it('gives null when there is no position at all', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);

    const result = acquirePosition();
    await vi.runAllTimersAsync();

    expect(await result).toBeNull();
  });
});

// TG-77 (cross-review, fourth cycle): the last-known read had no time limit. When the native call
// never answered, the acquisition never ended, so the hook showed neither the warning nor retried.
describe('the last known position has a time limit too', () => {
  it('gives null when getLastKnownPositionAsync never answers', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockReturnValue(new Promise(() => {}));

    let settled = false;
    const result = acquirePosition({ attempts: 1, attemptTimeoutMs: 10 });
    void result.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
    expect(settled).toBe(true);
    expect(await result).toBeNull();
  });

  it('still takes a cached position that answers within the limit', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(CACHED), 1_000)),
    );

    const result = acquirePosition({ attempts: 1 });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await result).toEqual({ location: CACHED, source: 'last_known' });
  });
});
