import { useCallback } from 'react';
import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { useRideStore } from '@/stores/ride.store';
import { positionReading, POSITION_REFRESH_MS } from './positionReading';

/** Keeps the phone's cached fix as the latest position, if it is newer than the one there is. */
export function noteCachedFix(fix: Location.LocationObject): void {
  useRideStore.getState().noteLatestPosition(positionReading(fix, Date.now()));
}

/**
 * The same for a fix the phone was asked to measure at `askedAt`. Android answers with one taken at
 * most 3 s before the question (expo-location, setMaxUpdateAgeMillis), so it is new even when its
 * time says otherwise. iOS dates its fixes with the phone's own clock, and that time is the one to read.
 */
export function noteNewFix(fix: Location.LocationObject, askedAt: number): void {
  useRideStore.getState().noteLatestPosition(
    positionReading(fix, Date.now(), Platform.OS === 'android' ? askedAt : undefined),
  );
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
  const askedAt = Date.now();
  // High: the answer is compared at 150 m, and a network position can be off by more than that.
  Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false })
    .then((fix) => noteNewFix(fix, askedAt))
    .catch(() => undefined);
  Location.getLastKnownPositionAsync()
    .then((fix) => { if (fix) noteCachedFix(fix); })
    .catch(() => undefined);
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
