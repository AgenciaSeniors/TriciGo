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
import { useRideStore } from '@/stores/ride.store';
import { isRecentReading, MEASURED_BEFORE_MS, positionReading, POSITION_REFRESH_MS, type PositionReading } from './positionReading';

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
}

export const askNow = (): PositionQuestion => ({ askedAt: performance.now(), date: Date.now(), visit });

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
 * The newest date an iPhone gave in this visit. A date that agrees with the hour proves nothing on its own: the
 * hour can have gone back by the very age of the position, before the app opened. What does is that another one,
 * newer, comes after it: the phone did not have it when it was asked for what it had. The first one of a visit
 * is only that, what the phone had.
 */
let newest: { visit: number; timestamp: number } | null = null;

/** `stored`: it is what the phone had, not what it answered. */
function firstTime(fix: Location.LocationObject, question: PositionQuestion, stored = false): Sighting {
  if (Platform.OS === 'android') return { question, madeNow: true };
  const { timestamp } = fix;
  if (!Number.isFinite(timestamp)) return { question, madeNow: false };
  const had = newest?.visit === visit ? newest.timestamp : null;
  if (had === null || timestamp > had) newest = { visit, timestamp };
  const before = firstSeen.get(timestamp);
  if (before) return before;
  // A browser has nothing stored to compare with, and "Solicitar" does not ask there: its date is enough.
  const afterIt = Platform.OS !== 'ios' || (!stored && had !== null && timestamp > had);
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
  const question = askNow();
  const fix = await Location.getLastKnownPositionAsync();
  if (fix) firstTime(fix, question, true);
  return fix;
}

/** With any other accuracy, or an interval, Android can answer with one older than MEASURED_BEFORE_MS. */
export type FixAccuracy = Location.Accuracy.Balanced | Location.Accuracy.High;

/** A position measured now. It counts when it arrives, also for who stopped waiting for it. */
export async function newFix(options: { accuracy: FixAccuracy; mayShowUserSettingsDialog?: boolean }): Promise<Location.LocationObject> {
  // An iPhone can answer with the one it has: read first, each time, it is known not to be the answer.
  if (Platform.OS === 'ios') await lastKnownFix().catch(() => null);
  const question = askNow();
  const fix = await Location.getCurrentPositionAsync(options);
  noteNewFix(fix, question);
  return fix;
}

/**
 * Whether the phone measured this for the question, or at most MEASURED_BEFORE_MS before. Android makes
 * sure of it, by its own uptime, and its date can be the GPS's: it is not read. iOS can answer with one
 * it had stored, dated on its own clock: it is new when it comes after that one (`newest`) with a date of
 * this moment. What it took to answer is counted by the uptime: the hour can move meanwhile. One the app saw
 * earlier than that, or before it left the front, is not new whatever its date says now.
 */
export function isNewFix(fix: Location.LocationObject, question: PositionQuestion): boolean {
  const seen = firstTime(fix, question);
  if (question.visit !== visit) return false;
  if (Platform.OS === 'android') return true;
  if (seen.question.visit !== visit || question.askedAt - seen.question.askedAt > MEASURED_BEFORE_MS) return false;
  return seen.madeNow && isDatedNow(fix, question);
}

/** Tells "Solicitar" what the phone answered. */
export function noteNewFix(fix: Location.LocationObject | null, question: PositionQuestion): void {
  if (fix && isNewFix(fix, question)) useRideStore.getState().noteLatestPosition(positionReading(fix, firstTime(fix, question).question.askedAt));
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
