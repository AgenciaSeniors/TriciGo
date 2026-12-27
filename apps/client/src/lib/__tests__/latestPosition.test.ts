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
const store = vi.hoisted(() => ({ latestPosition: null as null | { askedAt: number; latitude?: number; longitude?: number }, noteLatestPosition: vi.fn(), forgetLatestPosition: vi.fn() }));
vi.mock('@/stores/ride.store', () => ({ useRideStore: { getState: () => store } }));

import { Accuracy } from 'expo-location';
import { newerReading, pickupNeedsConfirmation, POSITION_RECENT_MS } from '../positionReading';
import { askNow, lastKnownFix, newFix, noteNewFix, noteUnaskedFix, recentPosition, refreshLatestPosition } from '../latestPosition';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOUR = 3_600_000;
/** No two with the same date, which is how the app knows them on an iPhone: there it has fractions of a millisecond. */
let measured = 0;
const fix = (ageMs = 0) => ({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp: Date.now() - ageMs + (measured += 1) / 1_000 }) as never;
/** What the iPhone says it has whenever it is asked, of yesterday: another one can be new. */
const hasOneStored = () => { phone.lastKnown.mockImplementation(async () => fix(25 * HOUR)); };
const noted = () => store.noteLatestPosition.mock.calls.map(([reading]) => reading);
const app = (state: string) => phone.appState[0]!(state);
const leaveAndComeBack = () => { app('background'); app('active'); };

beforeEach(() => {
  vi.resetAllMocks();
  phone.lastKnown.mockResolvedValue(null);
  leaveAndComeBack(); // what the phone gave in the test before is of another visit
  vi.clearAllMocks();
  phone.os = 'android';
  store.latestPosition = null;
  // As the store does.
  store.noteLatestPosition.mockImplementation((reading) => { store.latestPosition = newerReading(store.latestPosition as never, reading); });
  store.forgetLatestPosition.mockImplementation(() => { store.latestPosition = null; });
});

describe('a position the phone was asked to measure', () => {
  it('counts from the question, not from the answer', async () => {
    const question = await askNow();
    await new Promise((resolve) => setTimeout(resolve, 20));
    noteNewFix(fix(), question);
    expect(noted()).toEqual([{ ...CAPITOLIO, askedAt: question.askedAt }]);
  });

  // The date can be the GPS's, with the phone an hour ahead of it, as many are in Cuba.
  it.each([HOUR, -HOUR])('on Android it is new whatever its date (%d ms)', async (age) => {
    noteNewFix(fix(age), await askNow());
    expect(noted()).toHaveLength(1);
  });

  it.each([[0, 1], [4_000, 1], [6_000, 0], [30_000, 0], [HOUR, 0], [-HOUR, 0]])(
    'iOS can answer with one it had stored: dated %d ms before the question, %d noted', async (age, times) => {
      phone.os = 'ios';
      hasOneStored();
      noteNewFix(fix(age), await askNow());
      expect(noted()).toHaveLength(times);
    });

  it('does not count when the app was away between the question and the answer', async () => {
    const question = await askNow();
    app('inactive');
    noteNewFix(fix(), question);
    expect(noted()).toHaveLength(1);
    app('background');
    app('active');
    noteNewFix(fix(), question);
    expect(noted()).toHaveLength(1);
    noteNewFix(fix(), await askNow());
    expect(noted()).toHaveLength(2);
  });
});

// The permission was being read when the phone was locked, and the question went out after that. An
// Android phone asleep does not count the hour that follows.
it('a question asked while the app is away does not count when it is back', async () => {
  app('background');
  const question = await askNow();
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

  it.each([['ios', 4_900], ['ios', 4_000], ['android', 3_000]])('on %s, %d ms before: never recent past two minutes of its age', async (os, before) => {
    phone.os = os;
    hasOneStored();
    const question = await askNow();
    noteNewFix(fix(before), question);
    const last = countsFor(question);
    expect(last).toBeGreaterThan(100_000);
    expect(last + before).toBeLessThanOrEqual(POSITION_RECENT_MS);
  });

  // The hour had gone back one before the question, with a position of 20 minutes ago stored: it is dated
  // 40 minutes ahead. Then it is put right while the phone answers, and that date is in the past again.
  it('on iOS, the hour moved while it answers: a date after the question by more than the wait is not new', async () => {
    phone.os = 'ios';
    hasOneStored();
    const question = await askNow();
    const waited = vi.spyOn(performance, 'now').mockReturnValue(question.askedAt + 4_000);
    const hour = vi.spyOn(Date, 'now').mockReturnValue(question.date + HOUR + 4_000);
    const dated = (after: number) => ({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp: question.date + after }) as never;
    noteNewFix(dated(4_000), question);
    expect(noted()).toHaveLength(1);
    noteNewFix(dated(40 * 60_000), question);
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
        hasOneStored();
        noteNewFix(dated(date), await askNow());
        expect(noted()).toHaveLength(1);
      }
      store.noteLatestPosition.mockClear();
      now.mockReturnValue(uptime + HOUR); // the hour is the one of before
      noteNewFix(dated(date), await askNow());
      expect(noted()).toEqual([]);
      noteNewFix(dated(date + 300), await askNow()); // a new one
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
      noteNewFix(dated(date + change + 1_900), await askNow()); // a new one
      expect(noted()).toEqual([{ ...CAPITOLIO, askedAt: uptime + 2_000 }]);
      now.mockRestore();
      hour.mockRestore();
    });

  it('on iOS, the same one again in a few seconds counts from the first time', async () => {
    phone.os = 'ios';
    hasOneStored();
    const first = await askNow();
    const same = fix();
    noteNewFix(same, first);
    noteNewFix(same, { ...first, askedAt: first.askedAt + 3_000, date: first.date + 3_000 });
    expect(noted().map((reading) => reading.askedAt)).toEqual([first.askedAt, first.askedAt]);
  });

  it('on iOS, one seen before the app left the front is not new when it is back', async () => {
    phone.os = 'ios';
    hasOneStored();
    const same = fix();
    noteNewFix(same, await askNow());
    expect(noted()).toHaveLength(1);
    leaveAndComeBack();
    hasOneStored();
    store.noteLatestPosition.mockClear();
    noteNewFix(same, await askNow());
    expect(noted()).toEqual([]);
  });

  it('on iOS, without a date nobody knows how old it is', async () => {
    phone.os = 'ios';
    noteNewFix({ coords: { ...CAPITOLIO, accuracy: 10 } } as never, await askNow());
    noteNewFix({ coords: { ...CAPITOLIO, accuracy: 10 }, timestamp: NaN } as never, await askNow());
    expect(noted()).toEqual([]);
    hasOneStored();
    noteNewFix(fix(), await askNow()); // and it does not spoil the next one
    expect(noted()).toHaveLength(1);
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

// Codex, ninth review: the phone had one of an hour ago, and its hour went back one before the app opened.
// Dated now, seen for the first time: nothing but another measurement, after it, says where the rider is.
describe('on iOS, what the phone had stored when it was asked', () => {
  const pickup = { location: CAPITOLIO };
  const asks = () => pickupNeedsConfirmation(pickup, noted().at(-1) ?? null, performance.now(), 1);
  /** Dated `ms` after now, on the clock of the phone. */
  const dated = (ms: number) => fix(-ms);
  const measure = () => newFix({ accuracy: Accuracy.High });

  beforeEach(() => { phone.os = 'ios'; });

  it('does not count when it is what the phone answers, whatever its date', async () => {
    const hourOld = fix(HOUR);
    const now = Date.now();
    const wentBack = vi.spyOn(Date, 'now').mockReturnValue(now - HOUR); // before the app read anything
    phone.lastKnown.mockResolvedValue(hourOld);
    phone.current.mockResolvedValue(hourOld);
    await lastKnownFix();
    await measure();
    await refreshLatestPosition();
    expect(noted()).toEqual([]);
    expect(asks()).toBe(true);
    wentBack.mockRestore();
  });

  it('nor when nobody had read it: the phone is asked for it first', async () => {
    const had = dated(0);
    phone.lastKnown.mockResolvedValue(had);
    phone.current.mockResolvedValue(had);
    await refreshLatestPosition();
    expect(asks()).toBe(true);
  });

  // Codex, tenth review: the app knew one of two hours ago. Another app measured one an hour ago, and the hour
  // went back one: newer than the one known, and dated now. Only what the phone has at this question tells.
  it.each<[string, () => Promise<null>]>([['nothing', async () => null], ['an error', () => Promise.reject(new Error('no'))]])(
    'nor when it answers %s about what it had for this question, whatever was known before', async (_what, stored) => {
      phone.lastKnown.mockResolvedValue(fix(2 * HOUR));
      phone.current.mockRejectedValue(new Error('no signal'));
      await refreshLatestPosition();
      const hourOld = fix(HOUR);
      const now = Date.now();
      const wentBack = vi.spyOn(Date, 'now').mockReturnValue(now - HOUR);
      phone.lastKnown.mockImplementation(stored);
      phone.current.mockResolvedValue(hourOld);
      await measure();
      await refreshLatestPosition();
      expect(noted()).toEqual([]);
      expect(asks()).toBe(true);
      // The next time it says what it has, and it measures.
      phone.lastKnown.mockResolvedValue(hourOld);
      phone.current.mockResolvedValue(dated(100));
      await measure();
      expect(asks()).toBe(false);
      wentBack.mockRestore();
    });

  it('nor when the app left and came back before the phone was asked', async () => {
    phone.lastKnown.mockImplementation(async () => { leaveAndComeBack(); return fix(HOUR); });
    phone.current.mockResolvedValue(dated(0));
    await measure();
    expect(asks()).toBe(true);
  });

  it('nor one that is older than it', async () => {
    phone.lastKnown.mockResolvedValue(dated(200));
    phone.current.mockResolvedValue(dated(0));
    await measure();
    expect(asks()).toBe(true);
  });

  // Another app measured it with this one in front; then the network put the hour back.
  it('nor one that got stored while the app was open', async () => {
    phone.lastKnown.mockResolvedValue(fix(20 * 60_000));
    phone.current.mockRejectedValue(new Error('no signal'));
    await measure().catch(() => undefined);
    const had = dated(0);
    phone.lastKnown.mockResolvedValue(had);
    phone.current.mockResolvedValue(had);
    await measure();
    expect(asks()).toBe(true);
  });

  it('nor one of before the app left the front', async () => {
    phone.lastKnown.mockResolvedValue(fix(20 * 60_000));
    await lastKnownFix();
    leaveAndComeBack();
    phone.lastKnown.mockResolvedValue(null);
    phone.current.mockResolvedValue(dated(0));
    await measure();
    expect(asks()).toBe(true);
  });

  // The iPhone of every day: it has an old one, and measures another when it is asked.
  it.each([['20 minutes', 20 * 60_000], ['a day', 24 * HOUR], ['3 seconds', 3_000]])(
    'the one it measures then counts at once, with one of %s stored, and again when the app is back', async (_age, age) => {
      phone.lastKnown.mockResolvedValue(fix(age));
      phone.current.mockImplementation(async () => dated(0));
      await refreshLatestPosition();
      expect(asks()).toBe(false);
      leaveAndComeBack();
      store.noteLatestPosition.mockClear();
      phone.lastKnown.mockResolvedValue(dated(0));
      phone.current.mockImplementation(async () => dated(10));
      await refreshLatestPosition();
      expect(asks()).toBe(false);
    });

  it.each(['android', 'web'])('%s is asked only once, and its first answer counts', async (os) => {
    phone.os = os;
    phone.current.mockResolvedValue(fix());
    await measure();
    expect(phone.lastKnown).not.toHaveBeenCalled();
    expect(asks()).toBe(false);
  });
});

// Codex, 13th review: with a guest's booking open, the position shared for the rider's own ride said they had
// walked 222 m, and "Solicitar" went on with the pickup of before.
describe('a position that arrives without asking, from the ride being shared', () => {
  const at = (metres: number, accuracy = 20) => ({ coords: { latitude: CAPITOLIO.latitude + metres / 111_195, longitude: CAPITOLIO.longitude, accuracy } }) as never;
  beforeEach(() => { store.latestPosition = { ...CAPITOLIO, askedAt: performance.now() }; });

  it('away from the one the app knows, that one goes and the phone is asked again', async () => {
    phone.current.mockResolvedValue(fix());
    noteUnaskedFix(at(222));
    expect(store.forgetLatestPosition).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(store.noteLatestPosition).toHaveBeenCalledTimes(1));
    expect(phone.current).toHaveBeenCalledWith(expect.objectContaining({ accuracy: Accuracy.High }));
  });

  it.each([
    ['at the same place', 30, 20],
    ['not farther than it can be off', 222, 400],
  ])('%s, nothing changes', (_, metres, accuracy) => {
    noteUnaskedFix(at(metres, accuracy));
    expect(store.forgetLatestPosition).not.toHaveBeenCalled();
    expect(phone.current).not.toHaveBeenCalled();
  });

  it('never says by itself where the rider is', () => {
    store.latestPosition = null;
    noteUnaskedFix(at(0));
    expect(store.noteLatestPosition).not.toHaveBeenCalled();
    expect(phone.current).not.toHaveBeenCalled();
  });

  // Codex, 14th review: the answer on its way said again that they were at the pickup of before.
  describe('an answer to a question of before it', () => {
    const later = () => new Promise((resolve) => setTimeout(resolve, 5));
    const measuredAt = (metres: number) => ({ ...(at(metres) as object), timestamp: Date.now() + (measured += 1) / 1_000 }) as never;

    it.each([['with a known position', true], ['with none known yet', false]])('away from there it does not count, %s', async (_, known) => {
      if (!known) store.latestPosition = null;
      phone.current.mockReturnValue(new Promise(() => undefined));
      const question = await askNow();
      await later();
      noteUnaskedFix(at(222));
      store.latestPosition = null; // the one it knew has gone
      noteNewFix(measuredAt(0), question);
      expect(store.noteLatestPosition).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(phone.current).toHaveBeenCalled());
    });

    it('there, it counts', async () => {
      store.latestPosition = null;
      const question = await askNow();
      await later();
      noteUnaskedFix(at(222));
      noteNewFix(measuredAt(230), question);
      expect(noted()).toHaveLength(1);
    });

    it('asked after it, it counts wherever it is', async () => {
      store.latestPosition = null;
      noteUnaskedFix(at(222));
      await later();
      noteNewFix(measuredAt(0), await askNow());
      expect(noted()).toHaveLength(1);
    });

    it('an iPhone that repeats that measurement is not asked for it over and over', async () => {
      phone.os = 'ios';
      hasOneStored();
      store.latestPosition = null;
      const question = await askNow();
      const before = measuredAt(0);
      await later();
      noteUnaskedFix(at(222));
      phone.current.mockResolvedValue(before);
      noteNewFix(before, question);
      await vi.waitFor(() => expect(phone.current).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(phone.current).toHaveBeenCalledTimes(1);
      expect(store.noteLatestPosition).not.toHaveBeenCalled();
    });
  });
});

// Codex, 15th review: a new answer 445 m away, off by 200 m, was thrown away, and the position of before went on.
describe('an answer that is not enough to say where the rider is', () => {
  const at = (metres: number, accuracy: number, ageMs = 0) => ({
    coords: { latitude: CAPITOLIO.latitude + metres / 111_195, longitude: CAPITOLIO.longitude, accuracy }, timestamp: Date.now() - ageMs + (measured += 1) / 1_000,
  }) as never;
  const knownBefore = () => { store.latestPosition = { ...CAPITOLIO, askedAt: performance.now() - 60_000 }; };

  it('imprecise, and away by more than that: the one of before goes, and the phone is asked again', async () => {
    knownBefore();
    phone.current.mockResolvedValue(fix());
    noteNewFix(at(445, 200), await askNow());
    expect(store.forgetLatestPosition).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(store.noteLatestPosition).toHaveBeenCalledTimes(1));
  });

  it('of an age nobody knows, and away: the same', async () => {
    phone.os = 'ios';
    hasOneStored();
    knownBefore();
    noteNewFix(at(445, 20, 30_000), await askNow());
    expect(store.forgetLatestPosition).toHaveBeenCalledTimes(1);
  });

  it.each([['within what it can be off', 180, 200], ['at the same place', 0, 2_000]])('%s, the one of before stays', async (_, metres, accuracy) => {
    knownBefore();
    noteNewFix(at(metres, accuracy), await askNow());
    expect(store.forgetLatestPosition).not.toHaveBeenCalled();
    expect(phone.current).not.toHaveBeenCalled();
  });

  it('asked before the one the app knows, it says nothing about it', async () => {
    const question = await askNow();
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.latestPosition = { ...CAPITOLIO, askedAt: performance.now() };
    noteNewFix(at(445, 200), question);
    expect(store.forgetLatestPosition).not.toHaveBeenCalled();
  });

  // Codex, 16th review: the vaguer one took the place of the one that had denied the position.
  describe('with a question of before still on its way', () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
    beforeEach(() => {
      phone.current.mockReturnValue(new Promise(() => undefined));
    });

    it.each([['a vaguer one from there', 445], ['a vague one from the pickup', 0]])('%s does not bring back what was denied', async (_, metres) => {
      knownBefore();
      const old = await askNow();
      await wait();
      noteNewFix(at(445, 200), await askNow());
      noteNewFix(at(metres, 2_000), await askNow());
      noteNewFix(at(0, 20), old);
      expect(store.noteLatestPosition).not.toHaveBeenCalled();
      expect(store.latestPosition).toBeNull();
    });

    it('nor does a precise one that something vague denied later', async () => {
      const old = await askNow();
      await wait();
      const precise = await askNow();
      noteNewFix(at(445, 20), precise);
      expect(noted()).toHaveLength(1);
      store.latestPosition = noted()[0];
      await wait();
      noteNewFix(at(0, 200), await askNow());
      expect(store.latestPosition).toBeNull();
      noteNewFix(at(0, 20), old);
      expect(noted()).toHaveLength(1);
    });

    it('one asked after all of them counts', async () => {
      knownBefore();
      noteNewFix(at(445, 200), await askNow());
      noteNewFix(at(445, 2_000), await askNow());
      await wait();
      noteNewFix(at(0, 20), await askNow());
      expect(noted()).toHaveLength(1);
    });
  });

  // Codex, 17th review: asked in one order and answered in another, what the app knew was not the same.
  describe('whatever the order in which three answers arrive, the app ends up knowing the same', () => {
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    it.each([
      ['pickup, far, then vaguely the pickup', [[0, 20], [445, 20], [0, 200]], null],
      ['pickup, vaguely far, then vaguer', [[0, 20], [445, 200], [445, 2_000]], null],
      ['far, pickup, then vaguely far', [[445, 20], [0, 20], [445, 200]], null],
      ['vaguely far, vaguer, then the pickup', [[445, 200], [445, 2_000], [0, 20]], 0],
      ['pickup, vaguely far, then precisely far', [[0, 20], [445, 200], [445, 20]], 445],
      ['pickup, vaguely there, then vaguer', [[0, 20], [100, 200], [445, 2_000]], 0],
    ] as Array<[string, Array<[number, number]>, number | null]>)('%s', async (_, answers, expected) => {
      phone.current.mockReturnValue(new Promise(() => undefined));
      for (const order of orders) {
        leaveAndComeBack();
        const questions = [];
        for (const answer of answers) {
          questions.push({ answer, question: await askNow() });
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
        for (const i of order) noteNewFix(at(...questions[i]!.answer), questions[i]!.question);
        const metres = store.latestPosition && Math.round((store.latestPosition.latitude! - CAPITOLIO.latitude) * 111_195);
        expect(metres, order.join()).toBe(expected);
      }
      phone.current.mockClear();
      noteNewFix(at(0, 20), await askNow());
      expect(store.latestPosition).toMatchObject(CAPITOLIO);
      expect(phone.current).not.toHaveBeenCalled();
    });
  });

  it('a phone that only gives its approximate location is asked again once, not forever', async () => {
    knownBefore();
    phone.current.mockImplementation(async () => at(445, 200));
    noteNewFix(at(445, 200), await askNow());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(phone.current).toHaveBeenCalledTimes(1);
  });
});
