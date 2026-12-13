import { useCallback, useEffect, useRef } from 'react';
import { useBottomSheet } from '@gorhom/bottom-sheet';
import { runOnJS, useAnimatedReaction } from 'react-native-reanimated';
import { useTripSheetStore } from '@/stores/tripSheet.store';

interface TripSheetViewportProps {
  rideId: string;
  windowHeight: number;
  topInset: number;
}

/** Reads the real sheet, including content-sized snap points and positions during a drag. */
export function TripSheetViewport({ rideId, windowHeight, topInset }: TripSheetViewportProps) {
  const { animatedPosition } = useBottomSheet();
  const latestHeight = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [rideId, windowHeight, topInset]);

  // Sample the UI animation, at most 12.5 updates/s, rather than re-render the map each frame.
  const reportHeight = useCallback((height: number) => {
    if (!alive.current || !Number.isFinite(height)) return;
    latestHeight.current = height;
    if (timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      if (alive.current && latestHeight.current !== null) {
        useTripSheetStore.getState().setHeight(rideId, latestHeight.current);
      }
    }, 80);
  }, [rideId]);

  useAnimatedReaction(
    () => Math.max(0, Math.min(windowHeight - topInset, windowHeight - topInset - animatedPosition.value)),
    (height, previous) => {
      if (height !== previous) runOnJS(reportHeight)(height);
    },
    [windowHeight, topInset, reportHeight],
  );
  return null;
}
