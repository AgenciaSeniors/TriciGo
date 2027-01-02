import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Keyboard, Platform, TextInput, type ScrollView, type View } from 'react-native';
import { keyboardOverlap, type KeyboardEventLike } from './keyboardInset';

/** Air between the keyboard and the field, or what goes with it. */
const GAP = 12;

/** The ScrollView ref is its host view, and its type leaves out that and the view it moves. */
type ListRef = ScrollView & Pick<View, 'measureInWindow'> & { getInnerViewRef?: () => View | null };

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
 * much of the end of the list is under it. `under` is what goes with the field and has to be seen
 * with it, like its button, however tall the person's text size makes it.
 */
export function revealFocusedField(
  keyboard: ShownKeyboard,
  scroll: ScrollView | null,
  content: View | null,
  gap = GAP,
  covered?: number,
  under?: View | null,
): void {
  if (!scroll || !content) return;
  const list = scroll as ListRef;
  // What the list moves. `content` can start lower in it, under a paddingTop: read from `content`,
  // the scroll already done was short by that much and the field stayed cut ("Recargar", TG-479).
  const moving = list.getInnerViewRef?.() ?? content;
  withFocusedField(keyboard, content, (top, height, isCurrent) => {
    content.measureInWindow((_cx, contentTop) => {
      moving.measureInWindow((_mx, movingTop) => {
        list.measureInWindow((_sx, listTop, _sw, listHeight) => {
          const show = (bottom: number) => {
            if (!isCurrent()) return;
            const hidden = covered === undefined
              ? keyboardOverlap(keyboard.event, bottom)
              : bottom - (listTop + listHeight - covered);
            // A field taller than the room left keeps its start in view.
            const move = Math.min(hidden, contentTop + top - listTop);
            if (move > 0) list.scrollTo({ y: listTop - movingTop + move, animated: true });
          };
          const fieldEnd = contentTop + top + height + gap;
          if (!under) show(fieldEnd);
          else under.measureInWindow((_ux, underTop, _uw, underHeight) => show(Math.max(fieldEnd, underTop + underHeight + GAP)));
        });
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
 * iOS: once the keyboard is up, the whole field being typed in is above it.
 *
 * `automaticallyAdjustKeyboardInsets` makes the room, but it brings only the line
 * with the cursor into view, once: the next lines of a longer text were typed
 * behind the keyboard (TG-150). `contentRef` is the form, inside the ScrollView.
 *
 * `underRef` is what has to be seen with the field (revealFocusedField). When it appears once
 * something is typed, the keyboard is already up and tells nothing: what this returns goes on the
 * `onLayout` of what holds both.
 */
export function useRevealFocusedField(
  scrollRef: RefObject<ScrollView | null>,
  contentRef: RefObject<View | null>,
  underRef?: RefObject<View | null>,
): () => void {
  const shown = useRef<ShownKeyboard | null>(null);
  const reveal = useCallback(() => {
    if (!shown.current?.isUp()) return;
    revealFocusedField(shown.current, scrollRef.current, contentRef.current, GAP, undefined, underRef?.current);
  }, [scrollRef, contentRef, underRef]);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    return onKeyboardShown((keyboard) => {
      shown.current = keyboard;
      reveal();
    });
  }, [reveal]);
  return reveal;
}
