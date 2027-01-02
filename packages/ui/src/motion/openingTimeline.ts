import type { MotionLevel } from '@tricigo/theme';

// ============================================================
// The opening of the app (TG-457), «El rayo abre la pantalla»: the pin of the
// native splash steps aside and "TriciGo" comes out from behind it, the bolt of
// the logo strikes between them, and the screen opens in two onto the app. The
// first one on a phone is another (hopsTimeline.ts).
//
// One clock (0 to 1) drives the pin, the name and the strike, so there is a
// single animation on the interface thread. An interpolation with the native
// driver has no easing: a curve is a few straight pieces.
//
// No React Native in this file: its tests check the drawing on every screen.
// ============================================================

/**
 * How long the opening plays: the times of the proposal Eduardo chose. It was
 * 800 ms at first, with the movement over at 620, and nobody could see it.
 */
export const OPENING_MS = { full: 2000, simple: 2000, basic: 1350 } as const satisfies Record<MotionLevel, number>;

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

/**
 * The screen opening onto the app, once the opening ends: its two halves leave,
 * or it fades. The halves are the heavy part, so a weaker phone only fades.
 */
export const OPENING_EXIT = {
  full: { doorsMs: 680, fadeMs: 0 },
  simple: { doorsMs: 0, fadeMs: 300 },
  basic: { doorsMs: 0, fadeMs: 210 },
} as const satisfies Record<MotionLevel, { doorsMs: number; fadeMs: number }>;

export interface Track {
  inputRange: number[];
  outputRange: number[];
  extrapolate: 'clamp';
}

const PIECES = 12;
const CURVES = {
  /** Slow at both ends: a long way. */
  inOut: (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2),
  /** The same, gentler. */
  soft: (t: number) => (t < 0.5 ? 2 * t ** 2 : 1 - (2 - 2 * t) ** 2 / 2),
  /** Faster and faster: a fall. */
  in: (t: number) => t * t,
  /** Slower and slower: a throw. */
  out: (t: number) => 1 - (1 - t) ** 2,
} as const;
export type Curve = keyof typeof CURVES;

/** A value at given moments of a clock of `totalMs`, each reached along its curve. */
export function track(totalMs: number, points: ReadonlyArray<readonly [ms: number, value: number, curve?: Curve]>): Track {
  const [first, ...rest] = points;
  const inputRange = [first![0] / totalMs];
  const outputRange = [first![1]];
  let [fromMs, from] = first!;
  for (const [ms, value, curve = 'soft'] of rest) {
    // Standing still needs no pieces.
    const pieces = value === from ? 1 : PIECES;
    for (let piece = 1; piece <= pieces; piece++) {
      const t = piece / pieces;
      inputRange.push((fromMs + (ms - fromMs) * t) / totalMs);
      outputRange.push(from + (value - from) * CURVES[curve](t));
    }
    [fromMs, from] = [ms, value];
  }
  return { inputRange, outputRange, extrapolate: 'clamp' };
}

export function openingTracks() {
  const total = OPENING_MS.full;
  return {
    /** The pin goes to the left and the name comes out. */
    aside: track(total, [[OPENING_STILL_MS, 0], [880, 1, 'inOut']]),
    /** The bolt strikes from top to bottom. */
    strike: track(total, [[1360, 0], [1700, 1, 'in']]),
  };
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How far the bolt leans, in degrees. */
const ANGLE = 22;
/** Its thickness, half its middle stretch, and how far each step goes to the side. */
const BOLT = 10;
const MIDDLE = 50;
const STEP = 52;
/** What hides it until it strikes goes this much past it. */
const COVER_MARGIN = 8;
/** The orange edge of the right half, seen only when they separate. */
const EDGE = 28;
/** Two pieces of the same half overlap: turned edges side by side let light through. */
const OVERLAP = 12;
/** The pin that shows in the 120 dp picture of the native splash. */
export const PIN_GLYPH = { width: 47.8, height: 56.4 };
/** The narrowest screen where the pin and the name fit at their size. */
const FULL_WIDTH = 330;

const box = (left: number, right: number, top: number, bottom: number): Box => ({ left, top, width: right - left, height: bottom - top });

/**
 * Where everything goes on a screen, in dp from its centre. The bolt and the
 * two halves are straight pieces on axes of their own, turned ANGLE degrees
 * around (boltX, 0).
 */
export function openingLayout(width: number, height: number) {
  const fit = Math.min(1, width / FULL_WIDTH);
  const boltX = -88 * fit;
  const turn = (ANGLE * Math.PI) / 180;
  /** Farther than any corner of the screen. */
  const far = Math.ceil(Math.hypot(width / 2 - boltX, height / 2)) + 40;
  /** How much screen there is on each side of the bolt, along the axis the halves move on. */
  const across = (side: number) => side * Math.cos(turn) + (height / 2) * Math.sin(turn);
  const cover = box(-STEP - COVER_MARGIN, STEP + BOLT + COVER_MARGIN, -far, far);
  const under = OVERLAP;

  return {
    angle: ANGLE,
    boltX,
    far,
    left: [
      box(-far, -STEP, -far, -MIDDLE + OVERLAP),
      box(-far, 0, -MIDDLE, MIDDLE + OVERLAP),
      box(-far, STEP, MIDDLE, far),
    ],
    bolt: [
      box(-STEP, -STEP + BOLT, -far, -MIDDLE),
      box(-STEP, BOLT, -MIDDLE - BOLT, -MIDDLE),
      box(0, BOLT, -MIDDLE - BOLT, MIDDLE),
      box(0, STEP + BOLT, MIDDLE - BOLT, MIDDLE),
      box(STEP, STEP + BOLT, MIDDLE - BOLT, far),
    ],
    right: [
      box(-STEP - under, far, -far, -MIDDLE + OVERLAP),
      box(-under, far, -MIDDLE, MIDDLE + OVERLAP),
      box(STEP - under, far, MIDDLE, far),
    ],
    edge: [
      box(-STEP - under - EDGE, -STEP - under + 1, -far, -MIDDLE + EDGE),
      box(-under - EDGE, -under + 1, -MIDDLE, MIDDLE + EDGE),
      box(STEP - under - EDGE, STEP - under + 1, MIDDLE, far),
    ],
    cover,
    coverTravel: 2 * far,
    leftTravel: Math.ceil(across(width / 2 + boltX) + cover.left + cover.width) + 10,
    rightTravel: Math.ceil(across(width / 2 - boltX) + STEP + under + EDGE) + 10,
    pin: { x: -129 * fit, scale: 1.18 * fit, glyph: { width: PIN_GLYPH.width * 1.18 * fit, height: PIN_GLYPH.height * 1.18 * fit } },
    /** The name slides out inside a window that moves the other way. */
    window: { x: 34 * fit, shift: 145 * fit, width: 244 * fit, height: 60 * fit },
    name: { x: 44 * fit, width: 220 * fit, height: 52 * fit, inWindow: 10 * fit, hidden: -250 * fit },
  };
}
