import { useEffect, type RefObject } from 'react';
import { Keyboard, Platform, TextInput, type ScrollView, type View } from 'react-native';
import { keyboardOverlap } from './keyboardInset';

/** Air between the field and the keyboard. */
const GAP = 12;

/**
 * iOS: once the keyboard is up, scrolls `scrollRef` until the whole field being
 * typed in is above it.
 *
 * `automaticallyAdjustKeyboardInsets` makes the room, but it brings only the line
 * with the cursor into view, once: the next lines of a longer text were typed
 * behind the keyboard (TG-150).
 *
 * `contentRef` is the view with the form, inside the ScrollView. The screens left
 * under this one hear the keyboard too, so a field outside it is ignored.
 */
export function useRevealFocusedField(
  scrollRef: RefObject<ScrollView | null>,
  contentRef: RefObject<View | null>,
): void {
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      const field = TextInput.State.currentlyFocusedInput();
      const content = contentRef.current;
      const scroll = scrollRef.current;
      if (!field || !content || !scroll) return;
      field.measureLayout(
        content,
        (_x, top, _width, height) => {
          content.measureInWindow((_cx, contentTop) => {
            // The ScrollView ref is its host view, which its type leaves out.
            (scroll as unknown as View).measureInWindow((_sx, listTop) => {
              const covered = keyboardOverlap(event, contentTop + top + height + GAP);
              // A field taller than the room left keeps its start in view.
              const move = Math.min(covered, contentTop + top - listTop);
              if (move > 0) scroll.scrollTo({ y: listTop - contentTop + move, animated: true });
            });
          });
        },
        () => {},
      );
    });
    return () => shown.remove();
  }, [scrollRef, contentRef]);
}
