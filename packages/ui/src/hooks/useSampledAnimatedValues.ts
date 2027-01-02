import { useEffect, useRef, useState } from 'react';
import type { Animated } from 'react-native';

/**
 * Mirrors Animated values into React state, at most once every `intervalMs`.
 *
 * A Mapbox CircleLayer cannot read an Animated.Value, so the map pulses copied each animated
 * value into state from an `addListener` callback. That callback runs on every animation
 * frame: the driver map had three of them, so the whole map re-rendered about 180 times a
 * second while it showed the driver, and Sentry TRICIGO-MOBILE-1C recorded the driver app
 * dying with "Maximum update depth exceeded" raised inside one of those listeners. Sampling
 * keeps the animation itself as it was, on the native driver, and sets state once per
 * interval with all the values together.
 *
 * The animation keeps its own timing; only the copy React sees is coarser. A pulse halo
 * sampled at 20 per second still reads as smooth.
 */
export function useSampledAnimatedValues<K extends string>(
  values: Record<K, Animated.Value>,
  initial: Record<K, number>,
  intervalMs: number,
): Record<K, number> {
  const [sampled, setSampled] = useState<Record<K, number>>(initial);
  // The values are refs the caller created once; read them through a ref so a new object
  // literal on every render does not re-subscribe.
  const valuesRef = useRef(values);
  valuesRef.current = values;

  useEffect(() => {
    const entries = Object.entries(valuesRef.current) as [K, Animated.Value][];
    const latest = { ...initial };
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastFlush = 0;
    let disposed = false;

    const flush = () => {
      timer = null;
      if (disposed) return;
      lastFlush = Date.now();
      setSampled({ ...latest });
    };

    const ids = entries.map(([key, value]) =>
      value.addListener(({ value: v }) => {
        latest[key] = v;
        if (timer) return;
        timer = setTimeout(flush, Math.max(0, lastFlush + intervalMs - Date.now()));
      }),
    );

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      entries.forEach(([, value], i) => value.removeListener(ids[i]!));
    };
    // `initial` is only the starting point; the listeners are set up once per interval.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs]);

  return sampled;
}
