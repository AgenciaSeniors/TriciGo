import { useEffect, type RefObject } from 'react';
import { Keyboard, Platform, TextInput, type ScrollView, type View } from 'react-native';
import { keyboardOverlap, type KeyboardEventLike } from './keyboardInset';

/** Air between the field and the keyboard. */
const GAP = 12;

/** The part of React Native's host elements used here that its types leave out. */
interface HostNode {
  parentElement?: HostNode | null;
  tagName?: string;
}

/** A Modal rendered inside `content` is over it, not in it (the driver's cancel reason). */
function isInModalOf(content: HostNode, field: HostNode): boolean {
  let node = field.parentElement;
  while (node && node !== content) {
    if (node.tagName?.includes('ModalHostView')) return true;
    node = node.parentElement;
  }
  return false;
}

/**
 * Calls `found` when the field being typed in is inside `content`, with where it
 * is in it. Every mounted screen hears the keyboard, the ones under this one too.
 */
export function withFocusedField(content: View | null, found: (top: number, height: number) => void): void {
  const field = TextInput.State.currentlyFocusedInput();
  // measureLayout also answers for a field of a Modal, with its place in the Modal.
  if (!field || !content || isInModalOf(content as HostNode, field as HostNode)) return;
  field.measureLayout(content, (_x, top, _width, height) => found(top, height), () => {});
}

/** Scrolls until the field being typed in, and `gap` points under it, are above the keyboard. */
export function revealFocusedField(
  event: KeyboardEventLike,
  scroll: ScrollView | null,
  content: View | null,
  gap = GAP,
): void {
  if (!scroll || !content) return;
  withFocusedField(content, (top, height) => {
    content.measureInWindow((_cx, contentTop) => {
      // The ScrollView ref is its host view, which its type leaves out.
      (scroll as unknown as View).measureInWindow((_sx, listTop) => {
        const covered = keyboardOverlap(event, contentTop + top + height + gap);
        // A field taller than the room left keeps its start in view.
        const move = Math.min(covered, contentTop + top - listTop);
        if (move > 0) scroll.scrollTo({ y: listTop - contentTop + move, animated: true });
      });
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
