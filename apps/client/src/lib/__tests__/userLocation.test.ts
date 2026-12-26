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
vi.mock('@/stores/ride.store', () => ({ useRideStore: { getState: () => ({ noteLatestPosition: mockNote }) } }));
vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
vi.mock('react-native', () => ({ AppState: {}, Platform: { OS: 'android' } }));

import { readCachedLocation, getFreshPosition, LAST_KNOWN_LOCATION_KEY } from '../userLocation';

const HAVANA = { latitude: 23.1136, longitude: -82.3666 };
const fix = (coords = HAVANA, ageMs = 0) => ({ coords, timestamp: Date.now() - ageMs });

beforeEach(() => {
  vi.clearAllMocks();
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
  it('prefers the OS last-known fix and never asks for a fresh one', async () => {
    mockGetLastKnown.mockResolvedValue(fix());
    await expect(getFreshPosition()).resolves.toEqual(HAVANA);
    expect(mockGetCurrent).not.toHaveBeenCalled();
  });

  it('falls back to a fresh fix when there is no last-known one', async () => {
    mockGetLastKnown.mockResolvedValue(null);
    mockGetCurrent.mockResolvedValue(fix());
    await expect(getFreshPosition()).resolves.toEqual(HAVANA);
    expect(mockGetCurrent).toHaveBeenCalledTimes(1);
  });

  // TG-355: "Centrar en mi ubicación" took the pin to a position hours old.
  it('asks the OS only for a recent fix', async () => {
    mockGetLastKnown.mockResolvedValue(null);
    mockGetCurrent.mockResolvedValue(fix());
    await getFreshPosition();
    expect(mockGetLastKnown).toHaveBeenCalledWith({ maxAge: 2 * 60_000 });
  });

  it('gives up after 15 s without a signal', async () => {
    vi.useFakeTimers();
    mockGetLastKnown.mockResolvedValue(null);
    mockGetCurrent.mockReturnValue(new Promise(() => undefined));
    const answer = getFreshPosition();
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    await expect(answer).resolves.toBeNull();
  });

  // Codex, first round of TG-355: "Solicitar" did not hear about the position the button had just read.
  describe('tells where the phone is', () => {
    const noted = () => mockNote.mock.calls.map(([reading]) => reading).filter(Boolean);

    it('with the recent one it finds, at the time it was measured', async () => {
      const recent = fix(HAVANA, 60_000);
      mockGetLastKnown.mockResolvedValue(recent);
      await getFreshPosition();
      expect(noted()).toEqual([{ ...HAVANA, measuredAt: recent.timestamp }]);
    });

    it('with the one it measures, also when it comes after giving up', async () => {
      vi.useFakeTimers();
      let answer!: (pos: unknown) => void;
      mockGetLastKnown.mockResolvedValue(null);
      mockGetCurrent.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      const waited = getFreshPosition();
      await vi.advanceTimersByTimeAsync(15_000);
      await expect(waited).resolves.toBeNull();
      expect(noted()).toEqual([]);
      answer(fix());
      await vi.advanceTimersByTimeAsync(0);
      vi.useRealTimers();
      expect(noted()).toEqual([{ ...HAVANA, measuredAt: expect.any(Number) }]);
    });
  });

  it('a fix dated in the future is another clock\'s, of unknown age: it measures a new one', async () => {
    mockGetLastKnown.mockResolvedValue(fix({ latitude: 20, longitude: -76 }, -3_600_000));
    mockGetCurrent.mockResolvedValue(fix());
    await expect(getFreshPosition()).resolves.toEqual(HAVANA);
  });

  it('caches whatever it resolves so sibling views reuse it', async () => {
    mockGetLastKnown.mockResolvedValue(fix());
    await getFreshPosition();
    expect(mockSetItem).toHaveBeenCalledWith(
      LAST_KNOWN_LOCATION_KEY,
      JSON.stringify(HAVANA),
    );
  });

  it('rejects a non-finite fix and does not cache it', async () => {
    mockGetLastKnown.mockResolvedValue(null);
    mockGetCurrent.mockResolvedValue(fix({ latitude: NaN, longitude: -82.3 }));
    await expect(getFreshPosition()).resolves.toBeNull();
    expect(mockSetItem).not.toHaveBeenCalled();
  });

  it('returns null when both position APIs come up empty', async () => {
    mockGetLastKnown.mockResolvedValue(null);
    mockGetCurrent.mockResolvedValue(null);
    await expect(getFreshPosition()).resolves.toBeNull();
  });

  it('returns null when the location API throws', async () => {
    mockGetLastKnown.mockRejectedValue(new Error('location services off'));
    await expect(getFreshPosition()).resolves.toBeNull();
  });
});
