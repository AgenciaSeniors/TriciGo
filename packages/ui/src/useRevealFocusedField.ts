import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Keyboard, Platform, TextInput, type ScrollView, type View } from 'react-native';
import { keyboardOverlap, type KeyboardEventLike } from './keyboardInset';

/** Air between the field and the keyboard. */
const GAP = 12;

/**
 * Android runs the order to scroll before it makes the list longer (MountItemDispatcher). With the
 * animations off the list jumps at once and stops where the shorter one ended, so the order waits (ms).
 */
const LIST_GROWS_MS = 50;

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

/** Whether the field being typed in is known and is not in `view`: another screen's, or a Modal's. */
export function isTypingOutside(view: View | null): boolean {
  const field = TextInput.State.currentlyFocusedInput() as HostNode | null;
  if (!field) return false;
  let node = field.parentElement;
  while (node && node !== (view as HostNode | null)) {
    if (node.tagName?.includes('ModalHostView')) return true;
    node = node.parentElement;
  }
  return !node;
}

/** A keyboard on screen. The measures answer later: by then it may have closed. */
export interface ShownKeyboard {
  event: KeyboardEventLike;
  /** False once it closed, opened again, or the listener stopped. */
  isUp: () => boolean;
}

/** iOS: calls `onShown` every time the keyboard is up. Returns how to stop. */
export function onKeyboardShown(onShown: (keyboard: ShownKeyboard) => void): () => void {
  let latest = 0;
  const gone = () => {
    latest += 1;
  };
  const subscriptions = [
    Keyboard.addListener('keyboardDidShow', (event) => {
      const mine = ++latest;
      onShown({ event, isUp: () => mine === latest });
    }),
    Keyboard.addListener('keyboardWillHide', gone),
    Keyboard.addListener('keyboardDidHide', gone),
  ];
  return () => {
    gone();
    subscriptions.forEach((s) => s.remove());
  };
}

/**
 * Calls `found` when the field being typed in is inside `content`, with where it
 * is in it. Every mounted screen hears the keyboard, the ones under this one too.
 */
export function withFocusedField(
  keyboard: ShownKeyboard,
  content: View | null,
  found: (top: number, height: number, isCurrent: () => boolean) => void,
): void {
  const field = TextInput.State.currentlyFocusedInput();
  // measureLayout also answers for a field of a Modal, with its place in the Modal.
  if (!field || !content || isInModalOf(content as HostNode, field as HostNode)) return;
  const isCurrent = () => keyboard.isUp() && TextInput.State.currentlyFocusedInput() === field;
  field.measureLayout(
    content,
    (_x, top, _width, height) => {
      if (isCurrent()) found(top, height, isCurrent);
    },
    () => {},
  );
}

/**
 * Scrolls until the field being typed in, and `gap` points under it, are above the keyboard.
 *
 * iOS says where the keyboard starts on the screen. Android does not: there `covered` is how
 * much of the end of the list is under it.
 */
export function revealFocusedField(
  keyboard: ShownKeyboard,
  scroll: ScrollView | null,
  content: View | null,
  gap = GAP,
  covered?: number,
): void {
  if (!scroll || !content) return;
  withFocusedField(keyboard, content, (top, height, isCurrent) => {
    content.measureInWindow((_cx, contentTop) => {
      // The ScrollView ref is its host view, which its type leaves out.
      (scroll as unknown as View).measureInWindow((_sx, listTop, _sw, listHeight) => {
        if (!isCurrent()) return;
        const bottom = contentTop + top + height + gap;
        const hidden = covered === undefined
          ? keyboardOverlap(keyboard.event, bottom)
          : bottom - (listTop + listHeight - covered);
        // A field taller than the room left keeps its start in view.
        const move = Math.min(hidden, contentTop + top - listTop);
        if (move > 0) scroll.scrollTo({ y: listTop - contentTop + move, animated: true });
      });
    });
  });
}

/**
 * Scrolls until `view` is at the start of the list. `content` is what the list scrolls, and `view` is in it.
 * Measured when it is asked: what is above it can have come or gone since it was drawn. On Android both
 * need `collapsable={false}`.
 */
export function scrollToView(scroll: ScrollView | null, content: View | null, view: View | null): void {
  if (!scroll || !content) return;
  view?.measureLayout(content, (_x, top) => scroll.scrollTo({ y: Math.max(0, top - GAP), animated: true }), () => {});
}

/**
 * Once the keyboard is up, the whole field being typed in is above it. `contentRef` is
 * the form, inside the ScrollView.
 *
 * iOS: `automaticallyAdjustKeyboardInsets` makes the room, but it brings only the line
 * with the cursor into view, once: the next lines of a longer text were typed behind
 * the keyboard (TG-150).
 *
 * Android: only with `covered`, how much of the end of the list the keyboard covers (0
 * while it is closed), for a list that ends with that room (TG-479). What this returns
 * goes on the list's `onFocus`: with the keyboard already open, going to another field
 * tells nothing else.
 */
export function useRevealFocusedField(
  scrollRef: RefObject<ScrollView | null>,
  contentRef: RefObject<View | null>,
  covered = 0,
): () => void {
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    return onKeyboardShown((keyboard) => revealFocusedField(keyboard, scrollRef.current, contentRef.current));
  }, [scrollRef, contentRef]);

  const latest = useRef(0);
  const reveal = useCallback(() => {
    const mine = ++latest.current;
    if (covered === 0) return;
    const isUp = () => mine === latest.current;
    setTimeout(() => {
      if (isUp()) revealFocusedField({ event: {}, isUp }, scrollRef.current, contentRef.current, GAP, covered);
    }, LIST_GROWS_MS);
  }, [scrollRef, contentRef, covered]);
  useEffect(() => { reveal(); }, [reveal]);
  return reveal;
}
