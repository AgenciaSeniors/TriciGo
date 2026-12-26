import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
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

import { Accuracy } from 'expo-location';
import { POSITION_RECENT_MS } from '../positionReading';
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

  it.each([[0, 1], [4_000, 1], [6_000, 0], [30_000, 0], [HOUR, 0], [-HOUR, 0]])(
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
  await newFix({ accuracy: Accuracy.Balanced });
  expect(noted()).toHaveLength(1);
});

it('is recent while it cannot be older than two minutes', () => {
  store.latestPosition = { askedAt: performance.now() - 114_000 };
  expect(recentPosition()).toBe(store.latestPosition);
  store.latestPosition = { askedAt: performance.now() - 116_000 };
  expect(recentPosition()).toBeNull();
});

// An answer can be a position measured before the question, and its age counts from there. A tap that
// finds it recent finds one that is, however long before each phone accepts.
describe('a position measured before the question', () => {
  /** How long after the question the answer still counts, to the half second. */
  function countsFor(question: { askedAt: number }): number {
    store.latestPosition = noted()[0];
    let last = -1;
    for (let after = 0; after <= 2 * POSITION_RECENT_MS; after += 500) {
      const clock = vi.spyOn(performance, 'now').mockReturnValue(question.askedAt + after);
      if (recentPosition()) last = after;
      clock.mockRestore();
    }
    return last;
  }

  it.each([['ios', 4_900], ['ios', 4_000], ['android', 3_000]])('on %s, %d ms before: never recent past two minutes of its age', (os, before) => {
    phone.os = os;
    const question = askNow();
    noteNewFix(fix(before), question);
    const last = countsFor(question);
    expect(last).toBeGreaterThan(100_000);
    expect(last + before).toBeLessThanOrEqual(POSITION_RECENT_MS);
  });

  // The hour had gone back one before the question, with a position of 20 minutes ago stored: it is dated
  // 40 minutes ahead. Then it is put right while the phone answers, and that date is in the past again.
  it('on iOS, the hour moved while it answers: a date after the question by more than the wait is not new', () => {
    phone.os = 'ios';
    const question = askNow();
    const waited = vi.spyOn(performance, 'now').mockReturnValue(question.askedAt + 4_000);
    const hour = vi.spyOn(Date, 'now').mockReturnValue(question.date + HOUR + 4_000);
    const dated = (after: number) => ({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp: question.date + after }) as never;
    noteNewFix(dated(40 * 60_000), question);
    expect(noted()).toEqual([]);
    noteNewFix(dated(4_000), question);
    expect(noted()).toHaveLength(1);
    waited.mockRestore();
    hour.mockRestore();
  });

  // Codex, third review: an hour went by, the phone's hour went back one, and it answered with the same position.
  it.each([['asked before', false], ['the one it had stored', true]])(
    'on iOS, a measurement the app knows does not get young again with the hour: %s', async (_how, stored) => {
      phone.os = 'ios';
      const [uptime, date] = [performance.now(), Date.now() + 7 * HOUR + (stored ? 1 : 0)];
      const now = vi.spyOn(performance, 'now').mockReturnValue(uptime);
      const hour = vi.spyOn(Date, 'now').mockReturnValue(date);
      const dated = (timestamp: number) => ({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp }) as never;
      if (stored) {
        phone.lastKnown.mockResolvedValue(dated(date));
        await lastKnownFix();
      } else {
        noteNewFix(dated(date), askNow());
        expect(noted()).toHaveLength(1);
      }
      store.noteLatestPosition.mockClear();
      now.mockReturnValue(uptime + HOUR); // the hour is the one of before
      noteNewFix(dated(date), askNow());
      expect(noted()).toEqual([]);
      noteNewFix(dated(date + 300), askNow()); // a new one
      expect(noted()).toEqual([{ ...CAPITOLIO, askedAt: uptime + HOUR }]);
      now.mockRestore();
      hour.mockRestore();
    });

  // Codex, fourth review: the hour changes seconds after the app saw it, inside the 5 s that an answer may be old.
  it.each([['back', -HOUR], ['forward', HOUR]])(
    'on iOS, one that was of another moment the first time is not new when the hour goes %s', async (_way, change) => {
      phone.os = 'ios';
      // Far from the dates of the other cases: the app knows a measurement by its date, to the millisecond.
      const [uptime, date] = [performance.now(), Date.now() + 20 * HOUR + change];
      const now = vi.spyOn(performance, 'now').mockReturnValue(uptime);
      const hour = vi.spyOn(Date, 'now').mockReturnValue(date);
      const dated = (timestamp: number) => ({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp }) as never;
      phone.lastKnown.mockResolvedValue(dated(date + change)); // an hour away from what the phone says now
      await lastKnownFix();
      now.mockReturnValue(uptime + 2_000);
      hour.mockReturnValue(date + change + 2_000);
      phone.current.mockResolvedValue(dated(date + change));
      await newFix({ accuracy: Accuracy.High });
      expect(noted()).toEqual([]);
      noteNewFix(dated(date + change + 1_900), askNow()); // a new one
      expect(noted()).toEqual([{ ...CAPITOLIO, askedAt: uptime + 2_000 }]);
      now.mockRestore();
      hour.mockRestore();
    });

  it('on iOS, the same one again in a few seconds counts from the first time', () => {
    phone.os = 'ios';
    const first = askNow();
    const same = fix();
    noteNewFix(same, first);
    noteNewFix(same, { ...first, askedAt: first.askedAt + 3_000, date: first.date + 3_000 });
    expect(noted().map((reading) => reading.askedAt)).toEqual([first.askedAt, first.askedAt]);
  });

  it('on iOS, one seen before the app left the front is not new when it is back', () => {
    phone.os = 'ios';
    const same = fix();
    noteNewFix(same, askNow());
    app('background');
    app('active');
    store.noteLatestPosition.mockClear();
    noteNewFix(same, askNow());
    expect(noted()).toEqual([]);
  });

  it('on iOS, without a date nobody knows how old it is', () => {
    phone.os = 'ios';
    noteNewFix({ coords: { ...CAPITOLIO, accuracy: 10 } } as never, askNow());
    noteNewFix({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp: NaN } as never, askNow());
    expect(noted()).toEqual([]);
  });

  // What Android accepts goes with the accuracy that is asked for: these two are the only ones newFix
  // takes. A watch has no maximum of its own, and Google's is then its interval.
  it('on Android, five seconds cover the ways the app asks', () => {
    const expoLocation = dirname(createRequire(__filename).resolve('expo-location/package.json'));
    const kotlin = readFileSync(join(expoLocation, 'android/src/main/java/expo/modules/location/LocationHelpers.kt'), 'utf8');
    expect(kotlin).toContain('setMaxUpdateAgeMillis(locationParams.interval)');
    const olderBy = (accuracy: string) => Number(new RegExp(`ACCURACY_${accuracy} -> LocationParams\\(.*interval = (\\d+)\\)`).exec(kotlin)?.[1]);
    expect([olderBy('BALANCED'), olderBy('HIGH')]).toEqual([3_000, 2_000]);
  });
});
