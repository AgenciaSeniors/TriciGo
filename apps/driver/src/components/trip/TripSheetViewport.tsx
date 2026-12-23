import { useCallback, useEffect, useRef } from 'react';
import { useBottomSheet } from '@gorhom/bottom-sheet';
import { runOnJS, useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { useTripSheetStore, type TripSheetKind } from '@/stores/tripSheet.store';

interface TripSheetViewportProps {
  rideId: string;
  windowHeight: number;
  topInset: number;
  /** Which sheet it measures (TG8-08): the summary replaces the trip sheet with the same ride. */
  sheet?: TripSheetKind;
}

/** At most one UI → JS crossing per this interval while the sheet moves. */
export const SHEET_REPORT_INTERVAL_MS = 80;

/** Reads the real sheet, including content-sized snap points and positions during a drag. */
export function TripSheetViewport({ rideId, windowHeight, topInset, sheet = 'trip' }: TripSheetViewportProps) {
  const { animatedPosition } = useBottomSheet();
  const latestHeight = useSharedValue<number | null>(null);
  const lastCrossedAt = useSharedValue(-Infinity);
  const trailing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (trailing.current !== null) clearTimeout(trailing.current);
      trailing.current = null;
    };
  }, [rideId, windowHeight, topInset]);

  const store = useCallback((height: number) => {
    if (alive.current) useTripSheetStore.getState().setHeight(rideId, height, sheet);
  }, [rideId, sheet]);

  const report = useCallback((height: number) => {
    store(height);
    // The last position of a drag or a snap can land inside the interval and never cross:
    // read it once more after the movement, from JS, without a per-frame callback.
    if (trailing.current !== null) clearTimeout(trailing.current);
    trailing.current = setTimeout(() => {
      trailing.current = null;
      const last = latestHeight.value;
      if (last !== null && last !== height) store(last);
    }, SHEET_REPORT_INTERVAL_MS + 20);
  }, [store, latestHeight]);

  // Runs only when the position changes, and throttles on the UI thread before crossing.
  useAnimatedReaction(
    () => Math.max(0, Math.min(windowHeight - topInset, windowHeight - topInset - animatedPosition.value)),
    (height, previous) => {
      if (height === previous || !Number.isFinite(height)) return;
      latestHeight.value = height;
      const now = Date.now();
      if (now - lastCrossedAt.value < SHEET_REPORT_INTERVAL_MS) return;
      lastCrossedAt.value = now;
      runOnJS(report)(height);
    },
    [windowHeight, topInset, report],
  );
  return null;
}
