import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetItem = vi.fn();
const mockSetItem = vi.fn();
const mockGetLastKnown = vi.fn();
const mockGetCurrent = vi.fn();

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (...args: unknown[]) => mockGetItem(...args),
    setItem: (...args: unknown[]) => mockSetItem(...args),
  },
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  getLastKnownPositionAsync: (...args: unknown[]) => mockGetLastKnown(...args),
  getCurrentPositionAsync: (...args: unknown[]) => mockGetCurrent(...args),
  getForegroundPermissionsAsync: vi.fn(),
}));

const mockNote = vi.fn();
const mockStore = { latestPosition: null as unknown, noteLatestPosition: mockNote, forgetLatestPosition: vi.fn() };
const mockAppState = vi.hoisted(() => [] as Array<(state: string) => void>);
vi.mock('@/stores/ride.store', () => ({ useRideStore: { getState: () => mockStore } }));
vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
const mockPlatform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', () => ({ AppState: { addEventListener: (_: string, listener: (state: string) => void) => { mockAppState.push(listener); } }, Platform: mockPlatform }));

import { readCachedLocation, getFreshPosition, LAST_KNOWN_LOCATION_KEY } from '../userLocation';

const HAVANA = { latitude: 23.1136, longitude: -82.3666 };
// Each measurement has its own date: two of the same millisecond are the same one for the app, and a fast
// computer gave a test the one of the test before.
let lastDate = 0;
const fix = (coords = HAVANA, ahead = 0) => {
  lastDate = Math.max(Date.now(), lastDate + 1);
  return { coords, timestamp: lastDate + ahead };
};

beforeEach(() => {
  // What the phone said in the test before is of another visit.
  for (const state of ['background', 'active']) mockAppState[0]?.(state);
  vi.clearAllMocks();
  mockStore.latestPosition = null;
  mockPlatform.OS = 'android';
  mockSetItem.mockResolvedValue(undefined);
});

describe('readCachedLocation', () => {
  it('returns the cached point', async () => {
    mockGetItem.mockResolvedValue(JSON.stringify(HAVANA));
    await expect(readCachedLocation()).resolves.toEqual(HAVANA);
    expect(mockGetItem).toHaveBeenCalledWith(LAST_KNOWN_LOCATION_KEY);
  });

  it('returns null when nothing is cached', async () => {
    mockGetItem.mockResolvedValue(null);
    await expect(readCachedLocation()).resolves.toBeNull();
  });

  it('returns null on malformed JSON instead of throwing', async () => {
    mockGetItem.mockResolvedValue('{not json');
    await expect(readCachedLocation()).resolves.toBeNull();
  });

  // A NaN coordinate silently breaks the camera and poisons every bounds
  // computation downstream, so it must never leave this helper.
  it('rejects non-finite coordinates', async () => {
    mockGetItem.mockResolvedValue('{"latitude":null,"longitude":-82.3}');
    await expect(readCachedLocation()).resolves.toBeNull();
  });

  it('returns null when storage itself fails', async () => {
    mockGetItem.mockRejectedValue(new Error('storage unavailable'));
    await expect(readCachedLocation()).resolves.toBeNull();
  });
});

describe('getFreshPosition', () => {
  // TG-355: "Centrar en mi ubicación" took the pin to a position hours old.
  it('takes the position the app asked for a moment ago, without waiting for another', async () => {
    mockStore.latestPosition = { ...HAVANA, askedAt: performance.now() - 60_000 };
    await expect(getFreshPosition()).resolves.toMatchObject(HAVANA);
    expect(mockGetCurrent).not.toHaveBeenCalled();
  });

  it('measures one when that is older than two minutes, and never takes the one the phone had stored', async () => {
    mockStore.latestPosition = { latitude: 20, longitude: -76, askedAt: performance.now() - 121_000 };
    mockGetLastKnown.mockResolvedValue(fix({ latitude: 20, longitude: -76 }));
    mockGetCurrent.mockResolvedValue(fix());
    await expect(getFreshPosition()).resolves.toEqual(HAVANA);
    expect(mockGetLastKnown).not.toHaveBeenCalled();
  });

  // The pin went to a point of an hour ago, and confirming it there made it the rider's choice.
  it('on an iPhone that answers with one that says it is of an hour ago, there is no position', async () => {
    mockPlatform.OS = 'ios';
    mockGetCurrent.mockResolvedValue({ coords: HAVANA, timestamp: Date.now() - 3_600_000 });
    await expect(getFreshPosition()).resolves.toBeNull();
    expect(mockSetItem).not.toHaveBeenCalled();
    mockGetCurrent.mockResolvedValue(fix());
    await expect(getFreshPosition()).resolves.toEqual(HAVANA);
  });

  // Codex, tenth review: its hour had gone back, and for an hour "Centrar" said there was no position. The map
  // goes there; it is "Solicitar" that needs to know that it is new.
  it.each([['an hour ahead', async () => fix(HAVANA, 3_600_000)], ['nothing', async () => null], ['an error', () => Promise.reject(new Error('no'))]])(
    'on an iPhone that has %s stored, the one it measures is taken, and says nothing to "Solicitar"', async (_what, stored) => {
      mockPlatform.OS = 'ios';
      mockGetLastKnown.mockImplementation(stored);
      mockGetCurrent.mockImplementation(async () => fix());
      await expect(getFreshPosition()).resolves.toEqual(HAVANA);
      expect(mockNote).not.toHaveBeenCalled();
    });

  // Its date can be the GPS's, with the phone an hour ahead of it.
  it('on Android, whatever its date', async () => {
    mockGetCurrent.mockResolvedValue(fix(HAVANA, -3_600_000));
    await expect(getFreshPosition()).resolves.toEqual(HAVANA);
  });

  it('gives up after 15 s without a signal', async () => {
    vi.useFakeTimers();
    mockGetCurrent.mockReturnValue(new Promise(() => undefined));
    const answer = getFreshPosition();
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    await expect(answer).resolves.toBeNull();
  });

  // Codex, first round of TG-355: "Solicitar" did not hear about the position the button had just read.
  it('tells where the phone is, also when the answer comes after giving up', async () => {
    vi.useFakeTimers();
    let answer!: (pos: unknown) => void;
    mockGetCurrent.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const waited = getFreshPosition();
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(waited).resolves.toBeNull();
    expect(mockNote).not.toHaveBeenCalled();
    answer(fix());
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    expect(mockNote.mock.calls).toEqual([[{ ...HAVANA, askedAt: expect.any(Number) }]]);
  });

  it('caches whatever it resolves so sibling views reuse it', async () => {
    mockGetCurrent.mockResolvedValue(fix());
    await getFreshPosition();
    expect(mockSetItem).toHaveBeenCalledWith(
      LAST_KNOWN_LOCATION_KEY,
      JSON.stringify(HAVANA),
    );
  });

  it('rejects a non-finite fix and does not cache it', async () => {
    mockGetCurrent.mockResolvedValue(fix({ latitude: NaN, longitude: -82.3 }));
    await expect(getFreshPosition()).resolves.toBeNull();
    expect(mockSetItem).not.toHaveBeenCalled();
  });

  it('returns null when the phone has no position, or its location is off', async () => {
    mockGetCurrent.mockResolvedValue(null);
    await expect(getFreshPosition()).resolves.toBeNull();
    mockGetCurrent.mockRejectedValue(new Error('location services off'));
    await expect(getFreshPosition()).resolves.toBeNull();
  });
});
