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
import { isRecentReading, positionReading, POSITION_REFRESH_MS, type PositionReading } from './positionReading';

/** Two dates written by the phone in the same moment never match to the millisecond. */
const DATE_SLACK_MS = 5_000;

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

/**
 * The position the phone had stored. It says where the map opens and what the first pickup is, and
 * nothing about where the rider is now: it can be hours old, and it brings only a date to tell.
 */
export const lastKnownFix = (): Promise<Location.LocationObject | null> => Location.getLastKnownPositionAsync();

/** A position measured now. It counts when it arrives, also for who stopped waiting for it. */
export async function newFix(options: Location.LocationOptions): Promise<Location.LocationObject> {
  const question = askNow();
  const fix = await Location.getCurrentPositionAsync(options);
  noteNewFix(fix, question);
  return fix;
}

/**
 * Whether the phone measured this for the question. Android does it at most 3 s before, by its own
 * uptime (expo-location, setMaxUpdateAgeMillis), and its date can be the GPS's: it is not read. iOS can
 * answer with one it had stored, dated on its own clock: only a date after the question says it is new.
 */
export function isNewFix(fix: Location.LocationObject, question: PositionQuestion): boolean {
  if (question.visit !== visit) return false;
  return Platform.OS === 'android'
    || (fix.timestamp >= question.date - DATE_SLACK_MS && fix.timestamp <= Date.now() + DATE_SLACK_MS);
}

/** Tells "Solicitar" what the phone answered. */
export function noteNewFix(fix: Location.LocationObject | null, question: PositionQuestion): void {
  if (fix && isNewFix(fix, question)) useRideStore.getState().noteLatestPosition(positionReading(fix, question.askedAt));
}

/** Where the phone was up to two minutes ago, if the app knows. */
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
