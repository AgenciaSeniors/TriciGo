import { beforeEach, describe, expect, it, vi } from 'vitest';

// TG-355: which answers of the phone say where the rider is now, on each platform.

const phone = vi.hoisted(() => ({ os: 'android', appState: [] as Array<(state: string) => void>, current: vi.fn(), lastKnown: vi.fn() }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: (_: string, listener: (state: string) => void) => { phone.appState.push(listener); return { remove: () => undefined }; } },
  Platform: { get OS() { return phone.os; } },
}));
vi.mock('expo-router', () => ({ useFocusEffect: vi.fn() }));
vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  getForegroundPermissionsAsync: async () => ({ status: 'granted' }),
  getCurrentPositionAsync: phone.current,
  getLastKnownPositionAsync: phone.lastKnown,
}));
const store = vi.hoisted(() => ({ latestPosition: null as null | { askedAt: number }, noteLatestPosition: vi.fn(), forgetLatestPosition: vi.fn() }));
vi.mock('@/stores/ride.store', () => ({ useRideStore: { getState: () => store } }));

import { askNow, lastKnownFix, newFix, noteNewFix, recentPosition, refreshLatestPosition } from '../latestPosition';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOUR = 3_600_000;
const fix = (ageMs = 0) => ({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp: Date.now() - ageMs }) as never;
const noted = () => store.noteLatestPosition.mock.calls.map(([reading]) => reading);
const app = (state: string) => phone.appState[0]!(state);

beforeEach(() => {
  vi.clearAllMocks();
  phone.os = 'android';
  store.latestPosition = null;
});

describe('a position the phone was asked to measure', () => {
  it('counts from the question, not from the answer', async () => {
    const question = askNow();
    await new Promise((resolve) => setTimeout(resolve, 20));
    noteNewFix(fix(), question);
    expect(noted()).toEqual([{ ...CAPITOLIO, askedAt: question.askedAt }]);
  });

  // The date can be the GPS's, with the phone an hour ahead of it, as many are in Cuba.
  it.each([HOUR, -HOUR])('on Android it is new whatever its date (%d ms)', (age) => {
    noteNewFix(fix(age), askNow());
    expect(noted()).toHaveLength(1);
  });

  it.each([[0, 1], [4_000, 1], [30_000, 0], [HOUR, 0], [-HOUR, 0]])(
    'iOS can answer with one it had stored: dated %d ms before the question, %d noted', (age, times) => {
      phone.os = 'ios';
      noteNewFix(fix(age), askNow());
      expect(noted()).toHaveLength(times);
    });

  it('does not count when the app was away between the question and the answer', () => {
    const question = askNow();
    app('inactive');
    noteNewFix(fix(), question);
    expect(noted()).toHaveLength(1);
    app('background');
    app('active');
    noteNewFix(fix(), question);
    expect(noted()).toHaveLength(1);
    noteNewFix(fix(), askNow());
    expect(noted()).toHaveLength(2);
  });
});

// The permission was being read when the phone was locked, and the question went out after that. An
// Android phone asleep does not count the hour that follows.
it('a question asked while the app is away does not count when it is back', () => {
  app('background');
  const question = askNow();
  noteNewFix(fix(), question);
  store.forgetLatestPosition.mockClear();
  app('active');
  expect(store.forgetLatestPosition).toHaveBeenCalledTimes(1);
  store.noteLatestPosition.mockClear();
  noteNewFix(fix(), question);
  expect(noted()).toEqual([]);
});

it('what was known is forgotten when the app leaves the front, not when something covers it for a moment', () => {
  app('inactive');
  app('active');
  expect(store.forgetLatestPosition).not.toHaveBeenCalled();
  app('background');
  expect(store.forgetLatestPosition).toHaveBeenCalledTimes(1);
});

it('the position the phone had stored is never noted', async () => {
  phone.lastKnown.mockResolvedValue(fix());
  await lastKnownFix();
  expect(noted()).toEqual([]);
  phone.current.mockRejectedValue(new Error('no signal'));
  await refreshLatestPosition();
  expect(noted()).toEqual([]);
  phone.current.mockResolvedValue(fix());
  await newFix({});
  expect(noted()).toHaveLength(1);
});

it('is recent for two minutes', () => {
  store.latestPosition = { askedAt: performance.now() - 119_000 };
  expect(recentPosition()).toBe(store.latestPosition);
  store.latestPosition = { askedAt: performance.now() - 121_000 };
  expect(recentPosition()).toBeNull();
});
