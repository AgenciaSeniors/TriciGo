// ============================================================
// Where the phone is, for every part of the app that asks (TG-355).
//
// Whoever reads a position also tells "Solicitar" about it. A button that takes the map to the
// rider in Miramar, while the request goes on as if they were still at the Capitolio, is what
// happens when one of them forgets. So nobody else in the app asks expo-location for a position:
// positionReaders.test.ts reads the code.
// ============================================================

import { useCallback } from 'react';
import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { haversineDistance } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';
import {
  isRecentReading, MEASURED_BEFORE_MS, positionReading, POSITION_RECENT_MS, POSITION_REFRESH_MS, type PositionReading,
} from './positionReading';

/**
 * Changes when the app leaves the front, and when it is back. The uptime of an Android phone
 * (`performance.now()`) stands still while the phone sleeps, and it cannot sleep with the app in front:
 * only there does it count all the time that passes. What was known or asked before the app left, or
 * while it was away, has an unknown age when it is back.
 */
let visit = 0;
let away = false;
AppState.addEventListener('change', (state) => {
  const back = away && state === 'active';
  if (state !== 'background' && !back) return;
  away = !back;
  visit += 1;
  useRideStore.getState().forgetLatestPosition();
});

/** The moment the phone is asked where it is. */
export interface PositionQuestion {
  askedAt: number;
  date: number;
  visit: number;
  /** An iPhone: the date of the position it had, read for this question. NaN when it did not say. */
  had: number;
}

const rightNow = (): PositionQuestion => ({ askedAt: performance.now(), date: Date.now(), visit, had: NaN });

/**
 * Before asking where the phone is. An iPhone can answer with the position it has, so that one is read first,
 * for each question: another, newer, is the only proof that it measured. A reading of before does not do: what
 * the phone got meanwhile is newer than that too, and can be of an hour ago. When it does not say what it has,
 * nothing it answers is known to be new, and "Solicitar" opens the map.
 */
export async function askNow(): Promise<PositionQuestion> {
  const question = rightNow();
  if (Platform.OS !== 'ios') return question;
  const stored = await lastKnownFix().catch(() => null);
  return { ...question, had: stored?.timestamp ?? NaN };
}

/** The first time the app saw a measurement: for which question, and whether it was made while the app asked. */
interface Sighting {
  question: PositionQuestion;
  madeNow: boolean;
}

/** Whether a measurement is dated between a bit before the question and its answer, on the clock of the phone. */
function isDatedNow(fix: Location.LocationObject, question: PositionQuestion): boolean {
  const answered = question.date + performance.now() - question.askedAt;
  return fix.timestamp >= question.date - MEASURED_BEFORE_MS && fix.timestamp <= answered + MEASURED_BEFORE_MS;
}

/**
 * When the app first saw each measurement, by its date, on an iPhone. The hour of the phone can change, and
 * then one the app has known for an hour looks measured now: the uptime knows better. And one that was not of
 * that moment the first time is not of any other. A few are enough, an iPhone keeps one.
 */
const firstSeen = new Map<number, Sighting>();
const FIXES_REMEMBERED = 50;

/**
 * A date that agrees with the hour proves nothing on its own: the hour can have gone back by the very age of the
 * position. On an iPhone it also has to come after the one it had (`had`).
 */
function firstTime(fix: Location.LocationObject, question: PositionQuestion): Sighting {
  if (Platform.OS === 'android') return { question, madeNow: true };
  const { timestamp } = fix;
  if (!Number.isFinite(timestamp)) return { question, madeNow: false };
  const before = firstSeen.get(timestamp);
  if (before) return before;
  // A browser has nothing stored to compare with, and "Solicitar" does not ask there: its date is enough.
  const afterIt = Platform.OS !== 'ios' || timestamp > question.had;
  const sighting = { question, madeNow: afterIt && isDatedNow(fix, question) };
  firstSeen.set(timestamp, sighting);
  if (firstSeen.size > FIXES_REMEMBERED) firstSeen.delete(firstSeen.keys().next().value!);
  return sighting;
}

/**
 * The position the phone had stored. It says where the map opens and what the first pickup is, and
 * nothing about where the rider is now: it can be hours old, and it brings only a date to tell.
 */
export async function lastKnownFix(): Promise<Location.LocationObject | null> {
  const question = rightNow();
  const fix = await Location.getLastKnownPositionAsync();
  if (fix) firstTime(fix, question);
  return fix;
}

/** With any other accuracy, or an interval, Android can answer with one older than MEASURED_BEFORE_MS. */
export type FixAccuracy = Location.Accuracy.Balanced | Location.Accuracy.High;

/** A position measured now. It counts when it arrives, also for who stopped waiting for it. */
export async function newFix(options: { accuracy: FixAccuracy; mayShowUserSettingsDialog?: boolean }): Promise<Location.LocationObject> {
  const question = await askNow();
  const fix = await Location.getCurrentPositionAsync(options);
  noteNewFix(fix, question);
  return fix;
}

/**
 * Whether the phone measured this for the question, or at most MEASURED_BEFORE_MS before. Android makes
 * sure of it, by its own uptime, and its date can be the GPS's: it is not read. iOS can answer with one
 * it had stored, dated on its own clock: it is new when it comes after that one (`had`) with a date of
 * this moment. What it took to answer is counted by the uptime: the hour can move meanwhile. One the app saw
 * earlier than that, or before it left the front, is not new whatever its date says now.
 */
function isNewFix(fix: Location.LocationObject, question: PositionQuestion): boolean {
  const seen = firstTime(fix, question);
  if (question.visit !== visit) return false;
  if (Platform.OS === 'android') return true;
  if (seen.question.visit !== visit || question.askedAt - seen.question.askedAt > MEASURED_BEFORE_MS) return false;
  return seen.madeNow && isDatedNow(fix, question);
}

type Coords = Location.LocationObject['coords'];

/** Closer than this, it is the same place: the position shared with a driver arrives every 50 m. */
const MOVED_M = 50;
const isAwayFrom = (place: { latitude: number; longitude: number }, said: Coords): boolean =>
  haversineDistance(place, said) > Math.max(MOVED_M, said.accuracy ?? 0);

/** Something the phone said about where the rider is. `at`: when it was asked, or arrived when nobody asked. */
interface Statement { coords: Coords; at: number }

/**
 * All it said while a position can still be recent, precise or not, of a known age or not. A position counts only
 * while nothing said after it is away from it: one of them alone, the last, can be too vague to deny what the one
 * before it denied.
 */
let said: Statement[] = [];

function remember(statement: Statement): void {
  const now = performance.now();
  // An age that cannot be is not a young one, as in isRecentReading.
  said = [...said.filter(({ at }) => at <= now && now - at <= POSITION_RECENT_MS), statement];
}

const isPlace = ({ latitude, longitude }: Coords): boolean => Number.isFinite(latitude) && Number.isFinite(longitude);
const denies = ({ coords, at }: Statement, reading: PositionReading): boolean => at > reading.askedAt && isAwayFrom(reading, coords);

/** What is not enough to say where the rider is can deny the position the app knows: it goes, and is asked again. */
function doubt(statement: Statement): void {
  const { latestPosition, forgetLatestPosition } = useRideStore.getState();
  if (!latestPosition || !denies(statement, latestPosition)) return;
  forgetLatestPosition();
  void refreshLatestPosition();
}

/** Tells "Solicitar" what the phone answered: where the rider is, or only where they may no longer be. */
export function noteNewFix(fix: Location.LocationObject | null, question: PositionQuestion): void {
  if (!fix || !isPlace(fix.coords)) return;
  const isNew = isNewFix(fix, question);
  const { askedAt } = firstTime(fix, question).question;
  const statement = { coords: fix.coords, at: askedAt };
  remember(statement);
  const reading = isNew ? positionReading(fix, askedAt) : null;
  if (!reading) {
    doubt(statement);
    return;
  }
  const { latestPosition, noteLatestPosition } = useRideStore.getState();
  const denied = said.filter((later) => denies(later, reading));
  if (denied.length === 0) {
    noteLatestPosition(reading);
    return;
  }
  // Asked before something else said the rider is away from there. Asked again only for a question of before, or
  // an iPhone that repeats its answer would be asked forever.
  if (!latestPosition && denied.some(({ at }) => question.askedAt < at)) void refreshLatestPosition();
}

/**
 * Old by its own date, for who only takes a map there: nothing is requested with it, so it does not have to be
 * known to be new (an iPhone with one stored from the future, after its hour went back, could not prove another
 * for an hour). On Android the date can be the GPS's, and what it answers is of seconds ago.
 */
export function isDatedLongAgo(fix: Location.LocationObject, askedOn: number): boolean {
  return Platform.OS !== 'android' && fix.timestamp < askedOn - POSITION_RECENT_MS;
}

/**
 * One that arrives without asking: a ride in search shares its rider's position while they book another one.
 * Nobody knows how old it is, so it does not say where the rider is.
 */
export function noteUnaskedFix({ coords }: Pick<Location.LocationObject, 'coords'>): void {
  if (!isPlace(coords)) return;
  const statement = { coords, at: performance.now() };
  remember(statement);
  doubt(statement);
}

/** Where the phone was in the last two minutes, if the app knows. */
export function recentPosition(): PositionReading | null {
  const { latestPosition } = useRideStore.getState();
  return isRecentReading(latestPosition, performance.now()) ? latestPosition : null;
}

/**
 * Asks where the phone is now, without a permission prompt or a "turn on location" dialog. It never
 * touches the pickup.
 */
export async function refreshLatestPosition(): Promise<void> {
  try {
    if ((await Location.getForegroundPermissionsAsync()).status !== 'granted') return;
    // High: the answer is compared at 150 m, and a network position can be off by more than that.
    await newFix({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false });
  } catch {
    // No position: "Solicitar" asks the rider.
  }
}

/**
 * Keeps the latest position up to date on the home and while a booking is open: when the screen gets
 * the focus, when the app comes back to the front, and every POSITION_REFRESH_MS of an open booking.
 */
export function useLatestPosition(flowStep: string): void {
  const booking = flowStep === 'selecting';
  const wanted = booking || flowStep === 'idle';
  useFocusEffect(useCallback(() => {
    if (!wanted) return;
    void refreshLatestPosition();
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshLatestPosition();
    });
    const timer = booking ? setInterval(() => { void refreshLatestPosition(); }, POSITION_REFRESH_MS) : null;
    return () => {
      foreground.remove();
      if (timer) clearInterval(timer);
    };
  }, [booking, wanted]));
}
