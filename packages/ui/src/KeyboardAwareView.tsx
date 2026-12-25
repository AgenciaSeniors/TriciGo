import React, { useEffect, useRef, useState, type RefObject } from 'react';
import { Keyboard, LayoutAnimation, Platform, View, type KeyboardEvent, type ViewProps } from 'react-native';
import { keyboardInset, keyboardOverlap } from './keyboardInset';
import { isTypingOutside } from './useRevealFocusedField';

/** Android: tells how much the keyboard covers. With `fieldsRef`, only one for a field in that view. */
function onAndroidKeyboard(tell: (inset: number) => void, fieldsRef?: RefObject<View | null>): () => void {
  const show = Keyboard.addListener('keyboardDidShow', (e) => {
    tell(fieldsRef && isTypingOutside(fieldsRef.current) ? 0 : keyboardInset(e));
  });
  const hide = Keyboard.addListener('keyboardDidHide', () => tell(0));
  return () => {
    show.remove();
    hide.remove();
  };
}

/**
 * How much of the bottom of `viewRef` the keyboard covers, 0 while it is closed.
 *
 * iOS reports where the keyboard starts on the screen, so the view is measured on
 * the screen too. Android reports how much it covers above the navigation bar,
 * which is that number for a view that ends there (see keyboardInset.ts).
 *
 * `fieldsRef` (Android): only a keyboard for a field in that view counts. Every
 * mounted screen hears the keyboard, also the one of a Modal over it.
 */
export function useKeyboardInset(viewRef: RefObject<View | null>, fieldsRef?: RefObject<View | null>): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'ios') return onAndroidKeyboard(setInset, fieldsRef);

    // The measure answers later: one asked for a keyboard that has closed since
    // (or for a screen that is gone) does not count.
    let lastEvent = 0;
    const moveWithKeyboard = (e: KeyboardEvent, next: number) => {
      const duration = Math.max(e?.duration ?? 0, 10);
      LayoutAnimation.configureNext({ duration, update: { duration, type: 'keyboard' } });
      setInset(next);
    };
    const show = Keyboard.addListener('keyboardWillShow', (e) => {
      const event = ++lastEvent;
      viewRef.current?.measureInWindow((_x, y, _width, height) => {
        if (event === lastEvent) moveWithKeyboard(e, keyboardOverlap(e, y + height));
      });
    });
    const hide = Keyboard.addListener('keyboardWillHide', (e) => {
      lastEvent++;
      moveWithKeyboard(e, 0);
    });
    return () => {
      lastEvent++;
      show.remove();
      hide.remove();
    };
  }, [viewRef, fieldsRef]);
  return inset;
}

/**
 * The same for a list that iOS already makes room in (`automaticallyAdjustKeyboardInsets`):
 * always 0 there, and nothing listens. `listens` is false for a view with no list.
 */
export function useAndroidKeyboardInset(fieldsRef: RefObject<View | null>, listens = true): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android' || !listens) return;
    return onAndroidKeyboard(setInset, fieldsRef);
  }, [fieldsRef, listens]);
  return inset;
}

/**
 * A full-height container that keeps its content above the keyboard, for a
 * screen inside `Screen`.
 *
 * Not KeyboardAvoidingView, on either system:
 *   - iOS: it compares the view's position inside its parent with the keyboard's
 *     on the screen. Inside `Screen` the parent starts under the status bar, so
 *     the content came up 62 points short on an iPhone 17 and the chat's input
 *     stayed under the keyboard (TG-150).
 *   - Android with edge-to-edge: with 'height' the ride chat kept its input and
 *     Send under the keyboard (QA R2-07).
 */
export function KeyboardAwareView({ children, style, ...props }: ViewProps) {
  const viewRef = useRef<View>(null);
  const inset = useKeyboardInset(viewRef);
  return (
    <View ref={viewRef} style={[{ flex: 1 }, style, inset > 0 && { paddingBottom: inset }]} {...props}>
      {children}
    </View>
  );
}
