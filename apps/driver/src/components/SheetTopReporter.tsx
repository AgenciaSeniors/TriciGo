import { useCallback, useEffect, useRef } from 'react';
import { useBottomSheet } from '@gorhom/bottom-sheet';
import { runOnJS, useAnimatedReaction, useSharedValue } from 'react-native-reanimated';

/** At most one UI → JS crossing per this interval while the sheet moves. */
const REPORT_INTERVAL_MS = 80;

interface SheetTopReporterProps {
  /** The sheet's `topInset`: the library's position starts below it. */
  topInset?: number;
  /** The sheet's real top in its container, each time it moves (throttled) and where it stops. */
  onTop: (top: number) => void;
}

/**
 * TG-8 (TG8-01): where a bottom sheet really is, from the library's own position, so a
 * content-sized (dynamic) snap point or a content change without a new index is seen. The
 * sheet's index says nothing about either. Render it inside the sheet's content.
 */
export function SheetTopReporter({ topInset = 0, onTop }: SheetTopReporterProps) {
  const { animatedPosition } = useBottomSheet();
  const latest = useSharedValue<number | null>(null);
  const lastCrossedAt = useSharedValue(-Infinity);
  const trailing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);
  const onTopRef = useRef(onTop);
  onTopRef.current = onTop;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (trailing.current !== null) clearTimeout(trailing.current);
      trailing.current = null;
    };
  }, []);

  const report = useCallback((top: number) => {
    // It crossed from the UI thread: the sheet may be gone by now.
    if (!alive.current) return;
    onTopRef.current(top);
    // The last position of a drag or a snap can land inside the interval and never cross:
    // read it once more after the movement, from JS, without a per-frame callback.
    if (trailing.current !== null) clearTimeout(trailing.current);
    trailing.current = setTimeout(() => {
      trailing.current = null;
      const last = latest.value;
      if (last !== null && last !== top) onTopRef.current(last);
    }, REPORT_INTERVAL_MS + 20);
  }, [latest]);

  // Runs only when the position changes, and throttles on the UI thread before crossing.
  useAnimatedReaction(
    () => {
      const p = animatedPosition?.value;
      return typeof p === 'number' ? Math.max(0, p) + topInset : Number.NaN;
    },
    (top, previous) => {
      if (top === previous || !Number.isFinite(top)) return;
      latest.value = top;
      const now = Date.now();
      if (now - lastCrossedAt.value < REPORT_INTERVAL_MS) return;
      lastCrossedAt.value = now;
      runOnJS(report)(top);
    },
    [topInset, report],
  );
  return null;
}
