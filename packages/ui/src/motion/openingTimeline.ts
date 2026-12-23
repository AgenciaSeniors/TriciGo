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

/** Shown at least this long: what each level needs to finish its movement. */
export const OPENING_MS = { full: 800, simple: 450, basic: 250 } as const satisfies Record<MotionLevel, number>;

/** Never longer, ready or not: from here the app shows its own loading. */
export const OPENING_CAP_MS = 1200;

/**
 * The first screen is decided in an effect, after the app says it is ready: a
 * redirect to the login or to the sign-up. Covered until then, so nobody sees
 * a home that is not theirs for an instant.
 */
export const OPENING_SETTLE_MS = 150;

/** The screen opening onto the app, once the opening ends. */
export const OPENING_EXIT = {
  full: { waveMs: 300, fadeDelayMs: 240, fadeMs: 180 },
  simple: { waveMs: 0, fadeDelayMs: 0, fadeMs: 180 },
  basic: { waveMs: 0, fadeDelayMs: 0, fadeMs: 120 },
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
      fill: track(total, [[0, 0], [200, 1]]),
      pinY: track(total, [[120, 0], [340, OPENING_LAYOUT.pinY]]),
      pinScale: track(total, [[300, 1], [380, 1.06], [470, 1]]),
      road: track(total, [[180, 0], [380, 1]]),
      vehicleX: track(total, [[200, 320], [520, -8], [600, 0]]),
      vehicleOpacity: track(total, [[200, 0], [230, 1]]),
      wordmark: track(total, [[420, 0], [620, 1]]),
      wordmarkShift: track(total, [[420, 10], [620, 0]]),
    };
  }
  return {
    fill: track(total, [[0, 0], [160, 1]]),
    pinY: track(total, [[80, 0], [260, OPENING_LAYOUT.pinY]]),
    pinScale: track(total, [[0, 1], [1, 1]]),
    road: track(total, [[140, 0], [260, 1]]),
    vehicleX: track(total, [[160, 40], [360, 0]]),
    vehicleOpacity: track(total, [[160, 0], [320, 1]]),
    wordmark: track(total, [[220, 0], [400, 1]]),
    wordmarkShift: track(total, [[220, 0], [400, 0]]),
  };
}
