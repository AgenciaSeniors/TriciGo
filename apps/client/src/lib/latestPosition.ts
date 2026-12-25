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
import { positionReading, POSITION_REFRESH_MS, type PositionReading } from './positionReading';

const note = (reading: PositionReading | null): void => useRideStore.getState().noteLatestPosition(reading);

/** The position the phone already had, which can be hours old. */
export async function lastKnownFix(options?: Location.LocationLastKnownOptions): Promise<Location.LocationObject | null> {
  const fix = await Location.getLastKnownPositionAsync(options);
  if (fix) note(positionReading(fix, Date.now()));
  return fix;
}

/** A position measured now. It counts when it arrives, also for who stopped waiting for it. */
export async function newFix(options: Location.LocationOptions): Promise<Location.LocationObject> {
  const askedAt = Date.now();
  const fix = await Location.getCurrentPositionAsync(options);
  noteNewFix(fix, askedAt);
  return fix;
}

/**
 * A fix the phone was asked to measure at `askedAt`. Android answers with one taken at most 3 s
 * before the question (expo-location, setMaxUpdateAgeMillis), so it is new even when its time says
 * otherwise. iOS dates its fixes with the phone's own clock, and that time is the one to read.
 */
export function noteNewFix(fix: Location.LocationObject | null, askedAt: number): void {
  if (fix) note(positionReading(fix, Date.now(), Platform.OS === 'android' ? askedAt : undefined));
}

/**
 * Reads where the phone is now, without a permission prompt or a "turn on location" dialog. It never
 * touches the pickup. Each answer is kept on its own when it arrives: one that never comes (no signal)
 * holds nothing back.
 */
export async function refreshLatestPosition(): Promise<void> {
  try {
    if ((await Location.getForegroundPermissionsAsync()).status !== 'granted') return;
  } catch {
    return;
  }
  // High: the answer is compared at 150 m, and a network position can be off by more than that.
  newFix({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }).catch(() => undefined);
  lastKnownFix().catch(() => undefined);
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
