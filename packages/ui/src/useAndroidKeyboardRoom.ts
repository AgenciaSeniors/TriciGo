import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAndroidKeyboardInset } from './KeyboardAwareView';
import { revealFocusedField } from './useRevealFocusedField';

/**
 * Android says how tall the keyboard is when it opens, not when it changes: going from a
 * field of numbers to one of letters, Gboard grows about this much (dp). What ends over the
 * keyboard leaves it free.
 */
export const TALLER_KEYBOARD = 44;

/**
 * Android runs the order to scroll before it makes the list longer (MountItemDispatcher). With the
 * animations off the list jumps at once and stops where the shorter one ended, so the order waits (ms).
 */
const LIST_GROWS_MS = 50;

/**
 * Android: the field being typed in is above the keyboard. `covered` is how much of the end of
 * the list is under it: 0 for a list that ends over the keyboard, null while it is closed (and
 * always on iOS). `gap` is what stays in view under the field. What this returns goes on the list's
 * `onFocus`: with the keyboard already open, going to another field tells nothing else. It also goes
 * on the `onLayout` of a field that gets a button under it once something is typed: `underRef` is
 * that button (revealFocusedField).
 */
export function useAndroidFieldReveal(
  scrollRef: RefObject<ScrollView | null>,
  contentRef: RefObject<View | null>,
  covered: number | null,
  gap?: number,
  underRef?: RefObject<View | null>,
): () => void {
  const latest = useRef(0);
  const reveal = useCallback(() => {
    const mine = ++latest.current;
    if (covered === null) return;
    const isUp = () => mine === latest.current;
    setTimeout(() => {
      if (isUp()) revealFocusedField({ event: {}, isUp }, scrollRef.current, contentRef.current, gap, covered, underRef?.current);
    }, LIST_GROWS_MS);
  }, [scrollRef, contentRef, covered, gap, underRef]);
  useEffect(() => { reveal(); }, [reveal]);
  return reveal;
}

/**
 * Android: room for the keyboard at the end of a list that runs to the bottom of the screen.
 *
 * Android makes none, and with edge to edge the window does not get shorter: the end of a form
 * stayed under it (TG-479). Its number leaves out the navigation bar, which the keyboard covers
 * too, so `keyboardRoom` is added to the bar's inset and does not replace it. `revealField` goes
 * on the list's `onFocus`. Nothing happens on iOS (`automaticallyAdjustKeyboardInsets` does it).
 *
 * `contentRef` is what the list holds: only the keyboard of a field in it counts. `gap` is the one of
 * useAndroidFieldReveal.
 */
export function useAndroidKeyboardRoom(
  scrollRef: RefObject<ScrollView | null>,
  contentRef: RefObject<View | null>,
  { listens = true, gap }: { listens?: boolean; gap?: number } = {},
): { keyboardRoom: number; revealField: () => void } {
  const insets = useSafeAreaInsets();
  const keyboard = useAndroidKeyboardInset(contentRef, listens);
  const keyboardRoom = keyboard > 0 ? keyboard + TALLER_KEYBOARD : 0;
  const revealField = useAndroidFieldReveal(scrollRef, contentRef, keyboard > 0 ? keyboardRoom + insets.bottom : null, gap);
  return { keyboardRoom, revealField };
}
