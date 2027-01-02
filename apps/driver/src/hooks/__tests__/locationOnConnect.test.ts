// @vitest-environment jsdom
// ============================================================
// TriciGo driver — going online sends the position at once, even standing still (TG-77)
//
// 2026-12-06, iOS simulator, QA Triciclo at El Capitolio: "En línea · Buscando viajes", the
// heartbeat reached the server, but driver_profiles.current_location stayed NULL and a ride
// requested a few metres away produced no offer. The watcher (watchPositionAsync) only calls back
// after the driver moves, the OS had no cached fix, and the one getCurrentPositionAsync call
// rejected at once with kCLErrorDomain Code=0. Only when the GPS moved did the position arrive.
//
// Now the hook asks for the current position as soon as the driver connects (retrying while iOS
// says "location unknown", then the last known one) and sends it. If there is no position at all,
// it says so (positionMissing) and keeps trying, instead of staying "online" in silence.
// ============================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Alert } from 'react-native';
import { startBgLocationTracking } from '@/services/locationBackgroundTask';
import { __resetSettingsDialogForTests } from '@/services/locationSettingsDialog';

vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));

const storage = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => { storage.set(key, value); },
  },
}));

const appStateListeners: Array<(state: string) => void> = [];
vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  Platform: { OS: 'android' },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((_event: string, cb: (state: string) => void) => {
      appStateListeners.push(cb);
      return {
        remove: () => {
          const i = appStateListeners.indexOf(cb);
          if (i >= 0) appStateListeners.splice(i, 1);
        },
      };
    }),
  },
}));

const requestForegroundPermissionsAsync = vi.fn();
const getBackgroundPermissionsAsync = vi.fn();
const requestBackgroundPermissionsAsync = vi.fn();
const getCurrentPositionAsync = vi.fn();
const getLastKnownPositionAsync = vi.fn();
const watchPositionAsync = vi.fn();
vi.mock('expo-location', () => ({
  // Not granted: the hook asks, and what it is told is the answer of the question.
  getForegroundPermissionsAsync: async () => ({ status: 'undetermined' }),
  requestForegroundPermissionsAsync: () => requestForegroundPermissionsAsync(),
  getBackgroundPermissionsAsync: () => getBackgroundPermissionsAsync(),
  requestBackgroundPermissionsAsync: () => requestBackgroundPermissionsAsync(),
  getLastKnownPositionAsync: (...a: unknown[]) => getLastKnownPositionAsync(...a),
  getCurrentPositionAsync: (...a: unknown[]) => getCurrentPositionAsync(...a),
  watchPositionAsync: (...a: unknown[]) => watchPositionAsync(...a),
  Accuracy: { Lowest: 1, Balanced: 3, BestForNavigation: 6 },
}));

const updateDriverPosition = vi.fn();
const setOnlineStatus = vi.hoisted(() => vi.fn(async () => undefined));
// NetInfo says offline unless a test says otherwise: the seed position must not depend on it
// (the old seed skipped the send).
const getOnlineStatus = vi.fn(() => false);
vi.mock('@tricigo/api', () => ({
  driverService: {
    setOnlineStatus,
    sendHeartbeat: vi.fn(async () => undefined),
    updateDriverPosition: (...a: unknown[]) => updateDriverPosition(...a),
  },
  locationService: { bulkRecordRideLocations: vi.fn(async () => undefined) },
  getOnlineStatus: () => getOnlineStatus(),
}));

vi.mock('@tricigo/utils', () => ({
  smoothHeading: vi.fn((heading: number) => heading),
  mapLogger: { gps: vi.fn() },
}));

vi.mock('@/services/locationBuffer', () => ({
  initLocationBuffer: vi.fn(async () => undefined),
  bufferLocation: vi.fn(async () => undefined),
  flushBuffer: vi.fn(async () => []),
  newClientEventId: vi.fn(() => 'event-id'),
}));

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()) },
}));

const storeSetLocation = vi.fn();
vi.mock('@/stores/location.store', () => ({
  useLocationStore: { getState: () => ({ setLocation: storeSetLocation, heading: null }) },
}));

import {
  setDriverAvailability,
  useDriverLocationTracking,
  createPositionWriter,
  POSITION_RETRY_INTERVAL_MS,
  POSITION_WRITE_SLOT_MS,
} from '../useDriverLocation';
import * as locationHook from '../useDriverLocation';

// The driver app has one position writer for all its screens: each test starts with it idle.
const resetPositionWriter = () =>
  (locationHook as { resetPositionWriterForTests?: () => void }).resetPositionWriterForTests?.();

const DRIVER_ID = 'driver-profile-qa-triciclo';
const CAPITOLIO = {
  coords: { latitude: 23.1352, longitude: -82.3597, heading: null, speed: 0, accuracy: 5 },
  timestamp: Date.now(),
};
const UNKNOWN = new Error('The operation couldn’t be completed. (kCLErrorDomain error 0.)');

type HookResult = ReturnType<typeof useDriverLocationTracking>;
let latest: HookResult | null = null;

function Probe({ isOnline, activeRideId }: { isOnline: boolean; activeRideId: string | null }) {
  latest = useDriverLocationTracking(DRIVER_ID, isOnline, activeRideId);
  return null;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

async function render(isOnline: boolean, activeRideId: string | null = null) {
  if (!root) root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(createElement(Probe, { isOnline, activeRideId }));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function resetHarness() {
  __resetSettingsDialogForTests();
  resetPositionWriter();
  vi.useFakeTimers();
  vi.clearAllMocks();
  appStateListeners.length = 0;
  latest = null;
  requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  getBackgroundPermissionsAsync.mockResolvedValue({ status: 'denied' });
  requestBackgroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  storage.clear();
  // The driver does not move: the watcher never calls back unless a test fires it.
  watchPositionAsync.mockResolvedValue({ remove: vi.fn() });
  getLastKnownPositionAsync.mockResolvedValue(null);
  updateDriverPosition.mockResolvedValue(undefined);
  getOnlineStatus.mockReturnValue(false);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
}

async function teardownHarness() {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetPositionWriter();
}

describe('optional background location disclosure on manual connect (TG-110)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  it.each(['granted', 'denied'])('waits for the system decision (%s) before going online', async (status) => {
    const systemDecision = deferred<{ status: string }>();
    requestBackgroundPermissionsAsync.mockReturnValueOnce(systemDecision.promise);
    getCurrentPositionAsync.mockResolvedValue(CAPITOLIO);
    await render(false);

    const connecting = setDriverAvailability(DRIVER_ID, true);
    await advance(0);

    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    expect(setOnlineStatus).not.toHaveBeenCalled();

    vi.mocked(Alert.alert).mock.calls[0]?.[2]?.[1]?.onPress?.();
    await advance(0);
    expect(requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(setOnlineStatus).not.toHaveBeenCalled();
    expect(startBgLocationTracking).not.toHaveBeenCalled();

    systemDecision.resolve({ status });
    await connecting;
    expect(setOnlineStatus).toHaveBeenCalledExactlyOnceWith(DRIVER_ID, true, undefined);
    await render(true);
    expect(startBgLocationTracking).toHaveBeenCalledWith({ driverId: DRIVER_ID, rideId: null, mode: 'online' });

    await render(true, 'test-ride');
    expect(startBgLocationTracking).toHaveBeenCalledWith({ driverId: DRIVER_ID, rideId: 'test-ride', mode: 'ride' });
    await setDriverAvailability(DRIVER_ID, false);
    await render(false);
    await setDriverAvailability(DRIVER_ID, true);
    await render(true);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('connects after choosing Later and remembers the decision', async () => {
    const connecting = setDriverAvailability(DRIVER_ID, true);
    await advance(0);

    expect(setOnlineStatus).not.toHaveBeenCalled();
    vi.mocked(Alert.alert).mock.calls[0]?.[2]?.[0]?.onPress?.();
    await connecting;

    expect(setOnlineStatus).toHaveBeenCalledExactlyOnceWith(DRIVER_ID, true, undefined);
    await setDriverAvailability(DRIVER_ID, true);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it.each(['dismiss', 'background', 'timeout'] as const)(
    'releases the shift and allows a fresh connect after %s without a button',
    async (exit) => {
      let shiftChangeInFlight = false;
      const toggle = async () => {
        if (shiftChangeInFlight) return;
        shiftChangeInFlight = true;
        try {
          await setDriverAvailability(DRIVER_ID, true);
        } finally {
          shiftChangeInFlight = false;
        }
      };
      const connecting = toggle();
      await advance(0);
      const options = vi.mocked(Alert.alert).mock.calls[0]?.[3];
      if (exit === 'dismiss') options?.onDismiss?.();
      if (exit === 'background') {
        for (const listener of [...appStateListeners]) listener('background');
      }
      await advance(exit === 'timeout' ? 30_000 : 0);

      // Assert completion before awaiting: the broken implementation never settles.
      expect(shiftChangeInFlight).toBe(false);
      expect(options?.cancelable).toBe(true);
      await connecting;
      expect(setOnlineStatus).toHaveBeenCalledExactlyOnceWith(DRIVER_ID, true, undefined);
      expect(storage.get('driver_background_location_disclosure_seen')).toBe(
        exit === 'dismiss' ? '1' : undefined,
      );
      expect(requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
      expect(appStateListeners).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);

      // An alert that stayed on screen after the wait ended can still be answered: the answer counts.
      if (exit !== 'dismiss') {
        vi.mocked(Alert.alert).mock.calls[0]?.[2]?.[1]?.onPress?.();
        await advance(0);
        expect(storage.get('driver_background_location_disclosure_seen')).toBe('1');
        expect(requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
      }
      // Answered either way: the next connect does not ask again and is not held.
      const retry = toggle();
      await advance(0);
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect(shiftChangeInFlight).toBe(false);
      await retry;
      expect(setOnlineStatus).toHaveBeenCalledTimes(2);
      expect(requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(exit === 'dismiss' ? 0 : 1);
      expect(appStateListeners).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(storage.get('driver_background_location_disclosure_seen')).toBe('1');
    },
  );

  it('skips the disclosure when background access is already granted', async () => {
    getBackgroundPermissionsAsync.mockResolvedValueOnce({ status: 'granted' });

    await setDriverAvailability(DRIVER_ID, true);

    expect(setOnlineStatus).toHaveBeenCalledExactlyOnceWith(DRIVER_ID, true, undefined);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('going online sends the current position (TG-77)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  it('sends the position of a driver standing still, after iOS first says "location unknown"', async () => {
    getCurrentPositionAsync.mockRejectedValueOnce(UNKNOWN).mockResolvedValue(CAPITOLIO);

    await render(true);
    await advance(5_000);

    expect(updateDriverPosition).toHaveBeenCalledWith(
      expect.objectContaining({ driverId: DRIVER_ID, latitude: 23.1352, longitude: -82.3597 }),
    );
    expect(latest?.positionStatus).toBe('sent');
    expect(latest?.positionMissing).toBeNull();
  });

  it('says so when there is no position at all, keeps trying, and clears once one arrives', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);

    await render(true);
    await advance(40_000);

    expect(updateDriverPosition).not.toHaveBeenCalled();
    expect(latest?.positionStatus).toBe('no_fix');
    expect(latest?.positionMissing).toBe('missing');

    // The GPS comes back: the automatic retry sends it and the warning goes away.
    getCurrentPositionAsync.mockResolvedValue(CAPITOLIO);
    await advance(POSITION_RETRY_INTERVAL_MS + 1_000);

    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(latest?.positionStatus).toBe('sent');
    expect(latest?.positionMissing).toBeNull();
  });

  // TG-77 (cross-review, fourth cycle): a last-known read that never answered kept the first
  // position pending forever: no warning, and no retry (the retry only runs after a warning).
  it('warns and keeps trying when the cached position never answers', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockReturnValue(new Promise(() => {}));

    await render(true);
    await advance(60_000);

    expect(latest?.positionStatus).toBe('no_fix');
    expect(latest?.positionMissing).toBe('missing');
    const attemptsSoFar = getCurrentPositionAsync.mock.calls.length;

    // The GPS comes back: the automatic retry sends it and the warning goes away.
    getCurrentPositionAsync.mockResolvedValue(CAPITOLIO);
    await advance(POSITION_RETRY_INTERVAL_MS + 1_000);

    expect(getCurrentPositionAsync.mock.calls.length).toBeGreaterThan(attemptsSoFar);
    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(latest?.positionStatus).toBe('sent');
    expect(latest?.positionMissing).toBeNull();
  });

  it('retries at once when the driver taps "Reintentar", and shows it is retrying', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    await render(true);
    await advance(40_000);
    expect(latest?.positionMissing).toBe('missing');

    let answer!: (loc: typeof CAPITOLIO) => void;
    getCurrentPositionAsync.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await act(async () => latest!.retryPosition());
    expect(latest?.positionMissing).toBe('retrying');

    await act(async () => answer(CAPITOLIO));
    await advance(0);
    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(latest?.positionMissing).toBeNull();
  });

  it('asks again when the app comes back to the foreground without a position', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    await render(true);
    await advance(40_000);
    expect(latest?.positionMissing).toBe('missing');

    getCurrentPositionAsync.mockResolvedValue(CAPITOLIO);
    await act(async () => {
      for (const cb of [...appStateListeners]) cb('active');
    });
    await advance(0);

    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(latest?.positionStatus).toBe('sent');
  });

  it('warns when location permission is denied instead of staying online in silence', async () => {
    requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' });

    await render(true);
    await advance(0);

    expect(latest?.positionMissing).toBe('missing');
  });

  it('shows nothing while off shift', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);

    await render(false);
    await advance(40_000);

    expect(getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(latest?.positionStatus).toBe('idle');
    expect(latest?.positionMissing).toBeNull();
  });

  it('clears the warning when the driver goes offline', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    await render(true);
    await advance(40_000);
    expect(latest?.positionMissing).toBe('missing');

    await render(false);
    await advance(POSITION_RETRY_INTERVAL_MS * 2);

    expect(latest?.positionMissing).toBeNull();
    expect(updateDriverPosition).not.toHaveBeenCalled();
  });

  it('retries on its own when the position could not be sent', async () => {
    getCurrentPositionAsync.mockResolvedValue(CAPITOLIO);
    updateDriverPosition.mockRejectedValueOnce(new Error('Network request failed'));

    await render(true);
    await advance(1_000);
    expect(latest?.positionStatus).toBe('send_failed');
    // A network failure is the offline banner's job: no location warning.
    expect(latest?.positionMissing).toBeNull();

    await advance(POSITION_RETRY_INTERVAL_MS + 1_000);
    expect(updateDriverPosition).toHaveBeenCalledTimes(2);
    expect(latest?.positionStatus).toBe('sent');
  });
});

// ── Cross-review R1 (round 1): the first position and the watcher run in parallel ──
// The first position is not awaited before the watcher starts, so the watcher can deliver (and
// write) a newer position while the first one is still being acquired or written. A late first
// position must never replace it, neither on the map nor on the server.

function fixAt(latitude: number, longitude: number, timestamp: number) {
  return { coords: { latitude, longitude, heading: null, speed: 0, accuracy: 5 }, timestamp };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

// Where the driver is now (what the watcher reports), a few metres back, and a stale cached fix.
const NOW_SPOT = { lat: 23.1352, lng: -82.3597 };
const EARLIER_SPOT = { lat: 23.135, lng: -82.3593 };
const STALE_SPOT = { lat: 23.0, lng: -82.0 };

async function fireWatcher(loc: ReturnType<typeof fixAt>) {
  const callback = watchPositionAsync.mock.calls.at(-1)?.[1] as ((l: unknown) => void) | undefined;
  if (!callback) throw new Error('the watcher was not started');
  await act(async () => callback(loc));
}

const lastSent = () => updateDriverPosition.mock.calls.at(-1)?.[0];
const lastStored = () => storeSetLocation.mock.calls.at(-1)?.slice(0, 2);

describe('foreground location settings dialog (TG-161)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  const refusal = { code: 'ERR_LOCATION_SETTINGS_UNSATISFIED' };

  it('restarts a refused watcher with the same options and callback and processes its fixes', async () => {
    getCurrentPositionAsync.mockResolvedValue(null);
    watchPositionAsync.mockRejectedValueOnce(refusal);

    await render(true, 'ride-1');

    expect(watchPositionAsync).toHaveBeenCalledTimes(2);
    const [first, retry] = watchPositionAsync.mock.calls;
    expect(retry).toEqual([{ ...first![0], mayShowUserSettingsDialog: false }, first![1]]);
    expect(retry![1]).toBe(first![1]);

    await fireWatcher(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    expect(lastStored()).toEqual([NOW_SPOT.lat, NOW_SPOT.lng]);
  });

  it.each([false, true])('removes a late watcher after a ride change (fallback: %s)', async (fallback) => {
    getCurrentPositionAsync.mockResolvedValue(null);
    const stale = deferred<{ remove: () => void }>();
    const removeStale = vi.fn();
    const removeActive = vi.fn();
    if (fallback) watchPositionAsync.mockRejectedValueOnce(refusal);
    watchPositionAsync.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({ remove: removeActive });

    await render(true);
    expect(watchPositionAsync).toHaveBeenCalledTimes(fallback ? 2 : 1);
    await render(true, 'ride-2');
    await act(async () => { stale.resolve({ remove: removeStale }); });

    expect(removeStale).toHaveBeenCalledTimes(1);
    expect(removeActive).not.toHaveBeenCalled();
    await render(false);
    expect(removeActive).toHaveBeenCalledTimes(1);
    expect(removeStale).toHaveBeenCalledTimes(1);
  });

  it('leaves the dialog off in the next automatic TG-77 cycle', async () => {
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    await render(true);
    await advance(4_000);

    expect(latest?.positionMissing).toBe('missing');
    expect(getCurrentPositionAsync).toHaveBeenCalledTimes(3);
    expect(getCurrentPositionAsync).toHaveBeenNthCalledWith(1, {
      accuracy: 3,
      mayShowUserSettingsDialog: true,
    });
    expect(watchPositionAsync).toHaveBeenCalledWith(
      expect.objectContaining({ mayShowUserSettingsDialog: false }),
      expect.any(Function),
    );

    await advance(POSITION_RETRY_INTERVAL_MS + 4_000);
    const retryCalls = getCurrentPositionAsync.mock.calls.slice(3);
    expect(retryCalls).toEqual(
      Array.from({ length: 3 }, () => [{ accuracy: 3, mayShowUserSettingsDialog: false }]),
    );
  });
});

describe('a late first position never replaces a newer one from the watcher (TG-77)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  it('keeps the watcher position when the first position falls back to an old cached fix', async () => {
    getOnlineStatus.mockReturnValue(true);
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    const cached = deferred<ReturnType<typeof fixAt>>();
    getLastKnownPositionAsync.mockReturnValue(cached.promise);

    await render(true);
    await advance(4_000); // three "location unknown" answers, then the cache is read
    expect(getLastKnownPositionAsync).toHaveBeenCalledTimes(1);

    await fireWatcher(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    expect(updateDriverPosition).toHaveBeenCalledTimes(1);

    await act(async () => cached.resolve(fixAt(STALE_SPOT.lat, STALE_SPOT.lng, Date.now() - 30 * 60_000)));
    await advance(0);

    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(lastSent()).toEqual(expect.objectContaining({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng }));
    expect(latest?.location).toMatchObject({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng });
    expect(lastStored()).toEqual([NOW_SPOT.lat, NOW_SPOT.lng]);
    expect(latest?.positionStatus).toBe('sent');
  });

  it('keeps the watcher position when the current position asked for before it answers late', async () => {
    getOnlineStatus.mockReturnValue(true);
    const current = deferred<ReturnType<typeof fixAt>>();
    getCurrentPositionAsync.mockReturnValueOnce(current.promise);
    const askedAt = Date.now();

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    await act(async () => current.resolve(fixAt(EARLIER_SPOT.lat, EARLIER_SPOT.lng, askedAt)));
    await advance(0);

    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(lastSent()).toEqual(expect.objectContaining({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng }));
    expect(latest?.location).toMatchObject({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng });
    expect(lastStored()).toEqual([NOW_SPOT.lat, NOW_SPOT.lng]);
  });

  it('sends the watcher position instead when NetInfo kept it on the phone', async () => {
    // getOnlineStatus is false: the watcher buffers its sample and writes nothing.
    const current = deferred<ReturnType<typeof fixAt>>();
    getCurrentPositionAsync.mockReturnValueOnce(current.promise);
    const askedAt = Date.now();

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    expect(updateDriverPosition).not.toHaveBeenCalled();

    await act(async () => current.resolve(fixAt(EARLIER_SPOT.lat, EARLIER_SPOT.lng, askedAt)));
    await advance(0);

    expect(updateDriverPosition).toHaveBeenCalledTimes(1);
    expect(lastSent()).toEqual(expect.objectContaining({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng }));
    expect(latest?.location).toMatchObject({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng });
    expect(latest?.positionStatus).toBe('sent');
  });

  it('writes a newer first position only after a watcher write already on its way', async () => {
    getOnlineStatus.mockReturnValue(true);
    // The first attempt finds no position at all.
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    await render(true);
    await advance(5_000);
    expect(latest?.positionStatus).toBe('no_fix');

    // The watcher answers, and its write is slow.
    const watcherWrite = deferred<void>();
    updateDriverPosition.mockReturnValueOnce(watcherWrite.promise);
    await fireWatcher(fixAt(EARLIER_SPOT.lat, EARLIER_SPOT.lng, Date.now()));
    expect(updateDriverPosition).toHaveBeenCalledTimes(1);

    // The retry gets a current position while that write is still on its way.
    getCurrentPositionAsync.mockResolvedValue(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    await advance(POSITION_RETRY_INTERVAL_MS);
    // Not yet: the older write could otherwise reach the server after this newer one.
    expect(updateDriverPosition).toHaveBeenCalledTimes(1);

    await act(async () => watcherWrite.resolve());
    await advance(0);

    expect(updateDriverPosition).toHaveBeenCalledTimes(2);
    expect(lastSent()).toEqual(expect.objectContaining({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng }));
    expect(latest?.location).toMatchObject({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng });
  });

  it('on a retry, an old cached fix does not replace the watcher position either', async () => {
    // The first send fails (network), the watcher keeps a newer sample on the phone (NetInfo says
    // offline), and the retry only finds an old cached fix.
    getCurrentPositionAsync.mockResolvedValueOnce(fixAt(EARLIER_SPOT.lat, EARLIER_SPOT.lng, Date.now()));
    updateDriverPosition.mockRejectedValueOnce(new Error('Network request failed'));

    await render(true);
    await advance(1_000);
    expect(latest?.positionStatus).toBe('send_failed');

    await advance(5_000);
    await fireWatcher(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockResolvedValue(fixAt(STALE_SPOT.lat, STALE_SPOT.lng, Date.now() - 30 * 60_000));

    await advance(POSITION_RETRY_INTERVAL_MS + 5_000); // the retry: three "unknown" answers, then the cache

    expect(updateDriverPosition).toHaveBeenCalledTimes(2);
    expect(lastSent()).toEqual(expect.objectContaining({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng }));
    expect(latest?.location).toMatchObject({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng });
    expect(latest?.positionStatus).toBe('sent');
  });

  it('a first position still pending when the driver goes offline is not written', async () => {
    const current = deferred<ReturnType<typeof fixAt>>();
    getCurrentPositionAsync.mockReturnValueOnce(current.promise);

    await render(true);
    await render(false);
    await act(async () => current.resolve(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now())));
    await advance(0);

    expect(updateDriverPosition).not.toHaveBeenCalled();
    expect(latest?.positionStatus).toBe('idle');
  });
});

// ── Cross-review R1, round 2: one write of the position at a time ──
// Two update_driver_position calls on their way at once can reach the server in either order, and
// the server keeps the last one it receives. Round 2 showed the corrective re-write of round 1 doing
// exactly that: seed A on its way, watcher B, A ends and B is written again, watcher C, and the
// re-written B lands after C. Every write now goes through one writer, one at a time, newest first.

const SPOT_A = { lat: 23.13, lng: -82.35 };
const SPOT_B = { lat: 23.131, lng: -82.351 };
const SPOT_C = { lat: 23.132, lng: -82.352 };

/** A fake update_driver_position: each call waits until the test settles it; the server keeps the last one settled. */
function controlledServer() {
  const calls: Array<{
    latitude: number;
    longitude: number;
    settled: boolean;
    succeed: () => void;
    fail: (err: Error) => void;
  }> = [];
  const state = {
    calls,
    server: null as { lat: number; lng: number } | null,
    inFlight: 0,
    maxInFlight: 0,
  };
  updateDriverPosition.mockImplementation(
    (p: { latitude: number; longitude: number }) =>
      new Promise<void>((resolve, reject) => {
        state.inFlight += 1;
        state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
        const call = {
          latitude: p.latitude,
          longitude: p.longitude,
          settled: false,
          succeed: () => {
            call.settled = true;
            state.inFlight -= 1;
            state.server = { lat: p.latitude, lng: p.longitude };
            resolve();
          },
          fail: (err: Error) => {
            call.settled = true;
            state.inFlight -= 1;
            reject(err);
          },
        };
        calls.push(call);
      }),
  );
  return state;
}

/** The n-th call of the fake server (it must exist). */
function nthCall(state: ReturnType<typeof controlledServer>, n: number) {
  const call = state.calls[n];
  if (!call) throw new Error(`update_driver_position call ${n} was not made`);
  return call;
}

async function succeed(call: { succeed: () => void }) {
  await act(async () => call.succeed());
  await advance(0);
}

/** Settles every write still on its way, the newest request first, until none is left. */
async function settleNewestFirst(state: ReturnType<typeof controlledServer>) {
  for (let i = 0; i < 20; i++) {
    const open = state.calls.filter((c) => !c.settled);
    const newest = open[open.length - 1];
    if (!newest) return;
    await succeed(newest);
  }
  throw new Error('writes kept coming');
}

const sentLatitudes = () => updateDriverPosition.mock.calls.map((c) => (c[0] as { latitude: number }).latitude);

describe('one write of the driver position at a time, newest first (TG-77)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  it('ends on the newest position in the sequence that broke round 2 (seed A, watcher B, watcher C)', async () => {
    getOnlineStatus.mockReturnValue(true);
    const srv = controlledServer();
    getCurrentPositionAsync.mockResolvedValueOnce(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now()));

    await render(true);
    await advance(0);
    expect(sentLatitudes()).toEqual([SPOT_A.lat]);

    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    await succeed(nthCall(srv, 0)); // A reaches the server
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_C.lat, SPOT_C.lng, Date.now()));
    // Whatever is still on its way finishes newest request first.
    await settleNewestFirst(srv);

    expect(srv.server).toEqual(SPOT_C);
    expect(latest?.location).toMatchObject({ latitude: SPOT_C.lat, longitude: SPOT_C.lng });
    expect(lastStored()).toEqual([SPOT_C.lat, SPOT_C.lng]);
    expect(srv.maxInFlight).toBe(1);
  });

  it('never has two writes on their way, and only the newest waiting one goes out', async () => {
    getOnlineStatus.mockReturnValue(true);
    const srv = controlledServer();
    getCurrentPositionAsync.mockResolvedValueOnce(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now()));

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_C.lat, SPOT_C.lng, Date.now()));
    expect(sentLatitudes()).toEqual([SPOT_A.lat]);

    await succeed(nthCall(srv, 0));
    // B was overtaken while waiting: it is not written at all.
    expect(sentLatitudes()).toEqual([SPOT_A.lat, SPOT_C.lat]);
    await settleNewestFirst(srv);

    expect(srv.server).toEqual(SPOT_C);
    expect(srv.maxInFlight).toBe(1);
    expect(latest?.positionStatus).toBe('sent');
  });

  it('sends the waiting position after a write that failed, and only then', async () => {
    getOnlineStatus.mockReturnValue(true);
    const srv = controlledServer();
    getCurrentPositionAsync.mockResolvedValueOnce(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now()));

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    expect(sentLatitudes()).toEqual([SPOT_A.lat]);

    await act(async () => nthCall(srv, 0).fail(new Error('Network request failed')));
    await advance(0);
    expect(sentLatitudes()).toEqual([SPOT_A.lat, SPOT_B.lat]);

    await succeed(nthCall(srv, 1));
    expect(srv.server).toEqual(SPOT_B);
    expect(latest?.positionStatus).toBe('sent');
    expect(srv.maxInFlight).toBe(1);
  });

  it('a write that never settles holds the next one only for the slot time', async () => {
    getOnlineStatus.mockReturnValue(true);
    const srv = controlledServer();
    getCurrentPositionAsync.mockResolvedValueOnce(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now()));

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    await advance(POSITION_WRITE_SLOT_MS - 4_000);
    expect(sentLatitudes()).toEqual([SPOT_A.lat]);

    await advance(4_000);
    expect(sentLatitudes()).toEqual([SPOT_A.lat, SPOT_B.lat]);
    await succeed(nthCall(srv, 1));
    expect(srv.server).toEqual(SPOT_B);
    expect(latest?.positionStatus).toBe('sent');
  });

  it('drops a waiting position of a shift that ended', async () => {
    getOnlineStatus.mockReturnValue(true);
    const srv = controlledServer();
    getCurrentPositionAsync.mockResolvedValueOnce(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now()));

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    await render(false);
    await succeed(nthCall(srv, 0));
    await advance(0);

    expect(sentLatitudes()).toEqual([SPOT_A.lat]);
    expect(latest?.positionStatus).toBe('idle');
  });

  it('a failed watcher write before any success starts the retry, and the next write clears it', async () => {
    getOnlineStatus.mockReturnValue(true);
    const current = deferred<ReturnType<typeof fixAt>>();
    getCurrentPositionAsync.mockReturnValueOnce(current.promise);
    const askedAt = Date.now();
    updateDriverPosition.mockRejectedValueOnce(new Error('Network request failed'));

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(NOW_SPOT.lat, NOW_SPOT.lng, Date.now()));
    await advance(0);
    expect(latest?.positionStatus).toBe('send_failed');

    // The first position arrives late (older than the watcher's): the watcher's goes out instead.
    await act(async () => current.resolve(fixAt(EARLIER_SPOT.lat, EARLIER_SPOT.lng, askedAt)));
    await advance(0);

    expect(updateDriverPosition).toHaveBeenCalledTimes(2);
    expect(lastSent()).toEqual(expect.objectContaining({ latitude: NOW_SPOT.lat, longitude: NOW_SPOT.lng }));
    expect(latest?.positionStatus).toBe('sent');
  });
});

describe('createPositionWriter (TG-77)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  function pendingWrite(seq: number, log: string[], isCurrent: () => boolean = () => true) {
    let release!: (result?: 'sent' | 'skipped') => void;
    let refuse!: (err: Error) => void;
    const write = {
      seq,
      isCurrent,
      send: () =>
        new Promise<'sent' | 'skipped' | void>((resolve, reject) => {
          log.push(`send ${seq}`);
          release = resolve;
          refuse = reject;
        }),
    };
    return {
      write,
      release: (result?: 'sent' | 'skipped') => release(result),
      refuse: (err: Error) => refuse(err),
    };
  }

  it('keeps only the latest arrival waiting, whatever order it was submitted in', async () => {
    const log: string[] = [];
    const writer = createPositionWriter();
    const first = pendingWrite(1, log);
    const latestArrival = pendingWrite(3, log);
    const earlierArrival = pendingWrite(2, log);
    void writer.submit(first.write);
    const latestOutcome = writer.submit(latestArrival.write);
    await expect(writer.submit(earlierArrival.write)).resolves.toBe('superseded');

    first.release();
    await advance(0);
    expect(log).toEqual(['send 1', 'send 3']);
    latestArrival.release();
    await expect(latestOutcome).resolves.toBe('sent');
  });

  it('never sends an arrival not later than the last one sent; failed and skipped ones do not count', async () => {
    const log: string[] = [];
    const writer = createPositionWriter();
    const sent = pendingWrite(5, log);
    const sentOutcome = writer.submit(sent.write);
    sent.release('sent');
    await expect(sentOutcome).resolves.toBe('sent');

    await expect(writer.submit(pendingWrite(4, log).write)).resolves.toBe('superseded');

    const failing = pendingWrite(9, log);
    const failingOutcome = writer.submit(failing.write);
    failing.refuse(new Error('down'));
    await expect(failingOutcome).resolves.toBe('failed');

    const skipped = pendingWrite(12, log);
    const skippedOutcome = writer.submit(skipped.write);
    skipped.release('skipped');
    await expect(skippedOutcome).resolves.toBe('skipped');

    const retry = pendingWrite(8, log);
    const retryOutcome = writer.submit(retry.write);
    retry.release();
    await expect(retryOutcome).resolves.toBe('sent');
    expect(log).toEqual(['send 5', 'send 9', 'send 12', 'send 8']);
  });

  it('drops a waiting write whose screen or shift is gone', async () => {
    const log: string[] = [];
    const writer = createPositionWriter();
    let alive = true;
    const first = pendingWrite(1, log);
    const waiting = pendingWrite(2, log, () => alive);
    void writer.submit(first.write);
    const waitingOutcome = writer.submit(waiting.write);

    alive = false;
    writer.dropStale();
    await expect(waitingOutcome).resolves.toBe('stale');

    first.release();
    await advance(0);
    expect(log).toEqual(['send 1']);
  });

  it('a callback that throws does not stop the next write', async () => {
    const log: string[] = [];
    const writer = createPositionWriter();
    const first = pendingWrite(1, log);
    void writer.submit({
      ...first.write,
      onSent: () => {
        throw new Error('callback bug');
      },
    });
    const next = pendingWrite(2, log);
    const nextOutcome = writer.submit(next.write);
    first.release();
    await advance(0);
    next.release();
    await expect(nextOutcome).resolves.toBe('sent');
    expect(log).toEqual(['send 1', 'send 2']);
  });

  it('a send that throws at once counts as failed, and the next one goes', async () => {
    const writer = createPositionWriter();
    const sent: number[] = [];
    await expect(
      writer.submit({
        seq: 1,
        isCurrent: () => true,
        send: () => {
          throw new Error('sync failure');
        },
      }),
    ).resolves.toBe('failed');
    await expect(
      writer.submit({
        seq: 2,
        isCurrent: () => true,
        send: async () => {
          sent.push(2);
        },
      }),
    ).resolves.toBe('sent');
    expect(sent).toEqual([2]);
  });
});

// ── Cross-review, third cycle (round 1 of tg77-location-on-connect-v2) ──
// The reviewer's three probes: work of a screen that unmounted still wrote; a cached fix dated in
// the future (the phone's clock was corrected) froze every upload after it; and a write skipped for
// lack of a session counted as sent, which ended the retries with nothing on the server.

describe('the position writer, across screens, clocks and sessions (TG-77)', () => {
  beforeEach(resetHarness);
  afterEach(teardownHarness);

  it('an acquisition still pending when the screen unmounts does not write after the screen comes back', async () => {
    getOnlineStatus.mockReturnValue(true);
    const oldFix = deferred<ReturnType<typeof fixAt>>();
    getCurrentPositionAsync.mockReturnValueOnce(oldFix.promise);
    const oldAt = Date.now();
    let server: number | null = null;
    updateDriverPosition.mockImplementation(async (p: { latitude: number }) => {
      server = p.latitude;
      return 'sent';
    });

    await render(true);
    await act(async () => root!.unmount());
    root = null;
    await advance(2_000);
    getCurrentPositionAsync.mockResolvedValue(fixAt(SPOT_C.lat, SPOT_C.lng, Date.now()));
    await render(true);
    await advance(0);
    expect(server).toBe(SPOT_C.lat);

    await act(async () => oldFix.resolve(fixAt(SPOT_A.lat, SPOT_A.lng, oldAt)));
    await advance(0);

    expect(server).toBe(SPOT_C.lat);
    expect(sentLatitudes()).toEqual([SPOT_C.lat]);
    expect(lastStored()).toEqual([SPOT_C.lat, SPOT_C.lng]);
  });

  it('a write still waiting when the screen unmounts is not sent', async () => {
    getOnlineStatus.mockReturnValue(true);
    const srv = controlledServer();
    getCurrentPositionAsync.mockResolvedValue(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now()));

    await render(true);
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    await act(async () => root!.unmount());
    root = null;
    await succeed(nthCall(srv, 0));
    await advance(0);

    expect(sentLatitudes()).toEqual([SPOT_A.lat]);
  });

  it('a cached fix dated in the future does not hold back the positions after it', async () => {
    getOnlineStatus.mockReturnValue(true);
    getCurrentPositionAsync.mockRejectedValue(UNKNOWN);
    getLastKnownPositionAsync.mockResolvedValue(fixAt(SPOT_A.lat, SPOT_A.lng, Date.now() + 60 * 60_000));
    let server: number | null = null;
    updateDriverPosition.mockImplementation(async (p: { latitude: number }) => {
      server = p.latitude;
      return 'sent';
    });

    await render(true);
    await advance(4_000);
    expect(server).toBe(SPOT_A.lat);

    await advance(2_000);
    await fireWatcher(fixAt(SPOT_B.lat, SPOT_B.lng, Date.now()));
    await advance(2_000);
    await fireWatcher(fixAt(SPOT_C.lat, SPOT_C.lng, Date.now()));
    await advance(0);

    expect(server).toBe(SPOT_C.lat);
    expect(sentLatitudes()).toEqual([SPOT_A.lat, SPOT_B.lat, SPOT_C.lat]);
  });

  it('a write skipped for lack of a session is not taken as sent, and goes out once the session is back', async () => {
    let session = false;
    let rpcs = 0;
    // What driverService.updateDriverPosition answers with and without a session.
    updateDriverPosition.mockImplementation(async () => {
      if (!session) return 'no_session';
      rpcs += 1;
      return 'sent';
    });
    getCurrentPositionAsync.mockResolvedValue(CAPITOLIO);

    await render(true);
    await advance(0);
    expect(rpcs).toBe(0);
    expect(latest?.positionStatus).not.toBe('sent');

    session = true;
    await advance(POSITION_RETRY_INTERVAL_MS * 3);

    expect(rpcs).toBe(1);
    expect(latest?.positionStatus).toBe('sent');
  });
});
