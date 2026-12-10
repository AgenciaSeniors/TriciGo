import { useEffect, type RefObject } from 'react';
import { Keyboard, Platform, TextInput, type ScrollView, type View } from 'react-native';
import { keyboardOverlap, type KeyboardEventLike } from './keyboardInset';

/** Air between the field and the keyboard. */
const GAP = 12;

/**
 * Calls `found` when the field being typed in is inside `content`, with where it
 * and the content are on the screen. Every mounted screen hears the keyboard, the
 * ones under this one too.
 *
 * A field in a Modal rendered inside `content` (the driver's cancel reason) also
 * answers measureLayout, with its place in the Modal: there the two do not add up.
 */
export function withFocusedField(
  content: View | null,
  found: (fieldTop: number, height: number, contentTop: number) => void,
): void {
  const field = TextInput.State.currentlyFocusedInput();
  if (!field || !content) return;
  field.measureLayout(
    content,
    (_x, top, _width, height) => {
      content.measureInWindow((_cx, contentTop) => {
        field.measureInWindow((_fx, fieldTop) => {
          if (Math.abs(contentTop + top - fieldTop) <= 2) found(fieldTop, height, contentTop);
        });
      });
    },
    () => {},
  );
}

/** Scrolls until the field being typed in, and `gap` points under it, are above the keyboard. */
export function revealFocusedField(
  event: KeyboardEventLike,
  scroll: ScrollView | null,
  content: View | null,
  gap = GAP,
): void {
  if (!scroll || !content) return;
  withFocusedField(content, (fieldTop, height, contentTop) => {
    // The ScrollView ref is its host view, which its type leaves out.
    (scroll as unknown as View).measureInWindow((_sx, listTop) => {
      const covered = keyboardOverlap(event, fieldTop + height + gap);
      // A field taller than the room left keeps its start in view.
      const move = Math.min(covered, fieldTop - listTop);
      if (move > 0) scroll.scrollTo({ y: listTop - contentTop + move, animated: true });
    });
  });
}

/**
 * iOS: once the keyboard is up, the whole field being typed in is above it.
 *
 * `automaticallyAdjustKeyboardInsets` makes the room, but it brings only the line
 * with the cursor into view, once: the next lines of a longer text were typed
 * behind the keyboard (TG-150). `contentRef` is the form, inside the ScrollView.
 */
export function useRevealFocusedField(
  scrollRef: RefObject<ScrollView | null>,
  contentRef: RefObject<View | null>,
): void {
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      revealFocusedField(event, scrollRef.current, contentRef.current);
    });
    return () => shown.remove();
  }, [scrollRef, contentRef]);
}
