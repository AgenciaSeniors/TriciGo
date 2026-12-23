import type { MotionLevel } from '@tricigo/theme';

// ============================================================
// The opening of the app (TG-457): the pin of the native splash fills with
// orange, moves up, the tricycle arrives and parks, "TriciGo" appears and the
// screen opens onto the app.
//
// One clock (0 to 1) drives every part, so there is a single animation on the
// interface thread whatever the number of parts. An interpolation with the
// native driver has no easing: a curve is a few straight pieces.
// ============================================================

/**
 * How long the opening plays: the times of the preview Eduardo approved, so the
 * movement ends at 2.1 s at most and what it drew is seen for a moment. It was
 * 800 ms at first, with the movement over at 620, and nobody could see it.
 */
export const OPENING_MS = { full: 2350, simple: 1820, basic: 1350 } as const satisfies Record<MotionLevel, number>;

/**
 * Still for this long at the start, on the very picture of the native splash.
 * Android takes a moment to remove its own window after it is told to, and what
 * moves meanwhile is not seen.
 */
export const OPENING_STILL_MS = 280;

/**
 * Never longer, ready or not: from here the app shows its own loading. Above
 * the longest opening, because on a busy phone the movement starts late.
 */
export const OPENING_CAP_MS = 3000;

/**
 * The first screen is decided in an effect, after the app says it is ready: a
 * redirect to the login or to the sign-up. Covered until then, so nobody sees
 * a home that is not theirs for an instant.
 */
export const OPENING_SETTLE_MS = 150;

/** The screen opening onto the app, once the opening ends. */
export const OPENING_EXIT = {
  full: { waveMs: 560, fadeDelayMs: 480, fadeMs: 200 },
  simple: { waveMs: 0, fadeDelayMs: 0, fadeMs: 300 },
  basic: { waveMs: 0, fadeDelayMs: 0, fadeMs: 210 },
} as const satisfies Record<MotionLevel, { waveMs: number; fadeDelayMs: number; fadeMs: number }>;

export interface Track {
  inputRange: number[];
  outputRange: number[];
  extrapolate: 'clamp';
}

const PIECES = 6;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Values at given moments, eased out between each two, on a clock of `totalMs`. */
export function track(totalMs: number, points: ReadonlyArray<readonly [ms: number, value: number]>): Track {
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  points.forEach(([ms, value], i) => {
    if (i === 0) {
      inputRange.push(ms / totalMs);
      outputRange.push(value);
      return;
    }
    const [fromMs, from] = points[i - 1]!;
    for (let piece = 1; piece <= PIECES; piece++) {
      const t = piece / PIECES;
      inputRange.push((fromMs + (ms - fromMs) * t) / totalMs);
      outputRange.push(from + (value - from) * easeOut(t));
    }
  });
  return { inputRange, outputRange, extrapolate: 'clamp' };
}

/** Where each part ends, in dp from the centre of the screen. */
export const OPENING_LAYOUT = { pinY: -128, wordmarkY: -14, vehicleY: 114, roadY: 190 } as const;

/**
 * What each part does. The tricycle comes in from the right: the drawing looks
 * to the left, and from the other side it would arrive in reverse.
 */
export function openingTracks(level: 'full' | 'simple') {
  const total = OPENING_MS[level];
  if (level === 'full') {
    return {
      fill: track(total, [[OPENING_STILL_MS, 0], [896, 1]]),
      pinY: track(total, [[784, 0], [1344, OPENING_LAYOUT.pinY]]),
      pinScale: track(total, [[784, 1], [1064, 1.08], [1344, 1]]),
      road: track(total, [[896, 0], [1456, 1]]),
      vehicleX: track(total, [[1120, 320], [1904, -8], [2072, 0]]),
      vehicleOpacity: track(total, [[1120, 0], [1200, 1]]),
      wordmark: track(total, [[1568, 0], [2016, 1]]),
      wordmarkShift: track(total, [[1568, 10], [2016, 0]]),
    };
  }
  return {
    fill: track(total, [[OPENING_STILL_MS, 0], [622, 1]]),
    pinY: track(total, [[546, 0], [926, OPENING_LAYOUT.pinY]]),
    pinScale: track(total, [[0, 1], [1, 1]]),
    road: track(total, [[850, 0], [1230, 1]]),
    vehicleX: track(total, [[850, 40], [1230, 0]]),
    vehicleOpacity: track(total, [[850, 0], [1230, 1]]),
    wordmark: track(total, [[774, 0], [1078, 1]]),
    wordmarkShift: track(total, [[774, 0], [1078, 0]]),
  };
}
