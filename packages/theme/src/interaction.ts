// ============================================================
// TriciGo — Interaction Constants
// Touch targets, animation durations, and interaction specs
// ============================================================

/** Minimum touch target size in dp (Material Design standard) */
export const TOUCH_TARGET_MIN = 48;

/** Minimum spacing between touch targets in dp */
export const TOUCH_SPACING_MIN = 8;

/**
 * How much a phone moves things, decided once per start (packages/ui/src/motion):
 * - full: everything.
 * - simple: the same, shorter and without cascades.
 * - basic: fades only. Weak phones, old Androids, and everybody with "reduce motion" on.
 */
export type MotionLevel = 'full' | 'simple' | 'basic';

/**
 * The one motion vocabulary of the two apps (TG-457). Durations in ms.
 *
 * Only position, scale and opacity move, always with the native driver, so an
 * animation keeps going while JavaScript is busy. Nothing here delays what the
 * person asked for: the action fires first and the motion follows it.
 *
 * Not in the vocabulary on purpose: radar sweeps, glow rings, idle pulses and
 * ambient gradients. A new motion is added here, with its reason, or not at all.
 */
export const motion = {
  full: {
    /** Button and card under the finger. */
    press: { scale: 0.97, inMs: 90, outMs: 140 },
    /** A panel, a card or a list item that comes in. */
    enter: { ms: 220, shift: 12, maxDelayMs: 160 },
    /** The mark of something that worked. */
    success: { ms: 260, fromScale: 0.6 },
  },
  simple: {
    press: { scale: 0.98, inMs: 80, outMs: 120 },
    enter: { ms: 160, shift: 8, maxDelayMs: 0 },
    success: { ms: 180, fromScale: 0.85 },
  },
  basic: {
    press: { scale: 1, inMs: 0, outMs: 0 },
    enter: { ms: 0, shift: 0, maxDelayMs: 0 },
    success: { ms: 0, fromScale: 1 },
  },
} as const satisfies Record<MotionLevel, {
  press: { scale: number; inMs: number; outMs: number };
  enter: { ms: number; shift: number; maxDelayMs: number };
  success: { ms: number; fromScale: number };
}>;

/** Opacity values for states */
export const stateOpacity = {
  /** Disabled elements */
  disabled: 0.38,
  /** Secondary/muted text */
  muted: 0.5,
  /** Tertiary/hint text */
  hint: 0.4,
  /** Pressed overlay */
  pressed: 0.08,
  /** A text while it is touched. The red of «Eliminar» and «Cerrar sesión» still reads at 4.5:1 (TG-100). */
  pressedText: 0.8,
} as const;
