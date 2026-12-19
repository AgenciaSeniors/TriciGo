/** The part of a keyboard event the inset needs. */
export interface KeyboardEventLike {
  endCoordinates?: { height?: number; screenY?: number } | null;
}

/**
 * Android: how far the content has to move up so the keyboard does not cover it,
 * on a screen whose bottom sits on the navigation bar (Screen's safe area).
 *
 * Android reports `height` as the keyboard minus the navigation bar
 * (ReactRootView.checkForKeyboardEvents), which is exactly that. `screenY` is
 * ignored on purpose: it comes from the window's visible frame, which
 * KeyboardAvoidingView misreads under edge-to-edge (QA R2-07).
 */
export function keyboardInset(event: KeyboardEventLike | null | undefined): number {
  const height = event?.endCoordinates?.height;
  return typeof height === 'number' && height > 0 ? Math.round(height) : 0;
}

/**
 * iOS: how much the keyboard covers of a view whose bottom edge is at
 * `viewBottom` on the screen. An empty frame is no keyboard: iOS sends one when
 * "Prefer Cross-Fade Transitions" is on.
 */
export function keyboardOverlap(event: KeyboardEventLike | null | undefined, viewBottom: number): number {
  const screenY = event?.endCoordinates?.screenY ?? 0;
  if (keyboardInset(event) === 0 || screenY <= 0) return 0;
  return Math.max(0, Math.round(viewBottom - screenY));
}

/** Space a bottom sheet keeps above the keyboard for its form, in dp (TG-327). */
export const MIN_SHEET_SPACE = 200;

export interface SheetKeyboardSpace {
  /** Keyboard height Android reports (keyboardInset of the event). */
  keyboardHeight: number;
  /** Height of the sheet's root as laid out now, with the keyboard up. */
  rootHeight: number;
  /**
   * Height of the same root with the keyboard hidden, in the current
   * orientation. Null when unknown (the sheet opened with the keyboard up, or
   * the screen rotated since): then no resize is assumed.
   */
  restingHeight: number | null;
  /** Space kept for the sheet above the keyboard. */
  minSpace?: number;
}

/**
 * Android: how much a bottom sheet still has to lift for the keyboard (TG-327).
 *
 * Under edge-to-edge the Modal's window is usually not resized, so the whole
 * keyboard has to be reserved. But on some devices and windows (split screen,
 * freeform, landscape) the system does shrink the root: that part of the
 * keyboard is already out of the way and reserving it again left no room for
 * the form. Only the overlap left after the resize is reserved, and never so
 * much that less than `minSpace` remains for the sheet.
 */
export function sheetKeyboardInset({
  keyboardHeight, rootHeight, restingHeight, minSpace = MIN_SHEET_SPACE,
}: SheetKeyboardSpace): number {
  if (!(keyboardHeight > 0)) return 0;
  // Not laid out yet: nothing to compare with, reserve the whole keyboard.
  if (!(rootHeight > 0)) return Math.round(keyboardHeight);
  const resting = restingHeight != null && restingHeight > rootHeight ? restingHeight : rootHeight;
  const removed = resting - rootHeight;
  const overlap = Math.max(0, keyboardHeight - removed);
  const roomForSheet = Math.max(0, rootHeight - minSpace);
  return Math.round(Math.min(overlap, roomForSheet));
}
