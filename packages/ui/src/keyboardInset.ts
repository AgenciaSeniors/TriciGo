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

export interface SheetKeyboardSpace {
  /** Keyboard height Android reports (keyboardInset of the event). */
  keyboardHeight: number;
  /** Where the keyboard starts on the screen (endCoordinates.screenY), in dp. */
  keyboardTop: number | null | undefined;
  /**
   * Where the sheet's root ends in the window right now (measureInWindow y +
   * height), in dp. Null when not measured yet.
   */
  rootBottom: number | null | undefined;
}

/**
 * Android: how much a bottom sheet still has to lift for the keyboard (TG-327).
 *
 * Under edge-to-edge the Modal's window is usually not resized, so the whole
 * keyboard covers the sheet. On some devices and windows (split screen,
 * freeform, landscape) the system shrinks the root instead, and that part is
 * already out of the way. Both cases are the same measurement: what of the
 * root, as it is laid out now, lies below the top of the keyboard. No resting
 * height is remembered, so the order of the layout and keyboard events and
 * any Dimensions change do not matter. Nothing is kept back for the sheet
 * either: what the keyboard covers is reserved, and the form scrolls in what is
 * left. Never more than the keyboard itself (the navigation bar below it is
 * the sheet's safe-area padding).
 */
export function sheetKeyboardInset({ keyboardHeight, keyboardTop, rootBottom }: SheetKeyboardSpace): number {
  if (!(keyboardHeight > 0)) return 0;
  const measured = typeof rootBottom === 'number' && rootBottom > 0
    && typeof keyboardTop === 'number' && Number.isFinite(keyboardTop) && keyboardTop > 0;
  // Without both frames there is nothing to compare: reserve the whole keyboard.
  if (!measured) return Math.round(keyboardHeight);
  return Math.round(Math.min(keyboardHeight, Math.max(0, rootBottom - keyboardTop)));
}

export interface KeyboardTopSpace {
  /** endCoordinates.screenY of the last keyboardDidShow. */
  top: number | null | undefined;
  /** Screen height (Dimensions 'screen') when that event arrived. */
  screenHeightThen: number;
  /** Screen height now. */
  screenHeightNow: number;
}

/**
 * Android: where the keyboard starts now, from the last keyboard frame (TG-327).
 *
 * React Native 0.83 emits keyboardDidShow only when the IME's visibility
 * changes, so a rotation with the keyboard open sends no new frame. The
 * keyboard stays docked at the bottom of the screen, so its last frame is kept
 * at the same distance from the screen's bottom edge. When the screen height
 * did not change (the window resized for the keyboard, split screen) the top
 * is the reported one. A landscape keyboard is usually shorter than the
 * portrait one, so this errs on reserving a bit more, never less; a later
 * keyboardDidShow replaces it with the exact frame.
 */
export function keyboardTopNow({ top, screenHeightThen, screenHeightNow }: KeyboardTopSpace): number | null {
  if (typeof top !== 'number' || !Number.isFinite(top)) return null;
  if (!(screenHeightThen > 0) || !(screenHeightNow > 0)) return top;
  return top + (screenHeightNow - screenHeightThen);
}
