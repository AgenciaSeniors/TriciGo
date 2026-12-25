import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, Modal, ScrollView, Keyboard, KeyboardAvoidingView, Platform, Dimensions, type LayoutChangeEvent, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { shouldSheetCloseOnBack } from '@tricigo/utils';
import { keyboardInset } from './keyboardInset';

/** Share of the space above the keyboard the panel may take. */
const PANEL_MAX_SHARE = 0.88;
/** Gap between the form and the keyboard when it is up. */
const KEYBOARD_GAP = 8;

interface Geometry {
  width: number;
  height: number;
}

interface KeyboardFrame {
  /** What the keyboard covers of the window, as Android reports it. */
  height: number;
  /** Window and screen when it was reported: the frame belongs to them only. */
  window: Geometry | null;
  screen: Geometry | null;
}

const NO_KEYBOARD: KeyboardFrame = { height: 0, window: null, screen: null };

function geometry(dims: { width?: number; height?: number } | null | undefined): Geometry | null {
  const width = dims?.width;
  const height = dims?.height;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  return { width, height };
}

function sameGeometry(a: Geometry | null, b: Geometry | null): boolean {
  if (!a || !b) return true;
  return a.width === b.width && a.height === b.height;
}

// NativeWind can replace ScrollView with an interop component at JSX creation.
// Compare against the type produced by the same transform as the caller.
const scrollViewType = (<ScrollView />).type;

function hasFormScrollView(children: React.ReactNode): boolean {
  return React.isValidElement<ScrollViewProps>(children)
    && (children.type === ScrollView || children.type === scrollViewType)
    && !children.props.horizontal;
}

export interface BottomSheetProps {
  visible: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  className?: string;
  /**
   * Android: lift the form above the keyboard while it is up (TG-327). Opt-in.
   * Plain forms scroll as a unit on Android. To own the scroll view,
   * pass a vertical ScrollView as the single direct child.
   * React Native 0.83 makes the Modal's window edge-to-edge
   * (ReactModalHostView: decorFitsSystemWindows false), so the system never
   * resizes it, whatever windowSoftInputMode says. What the platform does give
   * is the IME inset of the window: keyboardDidShow's `height` is the window's
   * IME inset minus the navigation bar (ReactRootView.checkForKeyboardEvents),
   * in window coordinates, so it is used as is, with no screen coordinate or
   * measured root. That event comes only when the keyboard appears, so a frame
   * is kept only for the window it was reported in: a rotation or window
   * resize closes the keyboard and the next tap brings the real frame. iOS
   * keeps its KeyboardAvoidingView padding.
   */
  avoidKeyboard?: boolean;
  /** The panel's colour over a screen that does not follow the theme, as the driver's trip, always dark. */
  panelColor?: string;
  /** Stays in view under a form that scrolls, above the keyboard too: the button that sends it. With
   *  `avoidKeyboard`; a form with its own ScrollView gives it `flexShrink: 1`. */
  footer?: React.ReactNode;
}

export function BottomSheet({
  visible,
  onClose,
  children,
  className,
  avoidKeyboard = false,
  panelColor,
  footer,
}: BottomSheetProps) {
  const { t } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const keyboardVisible = useRef(Keyboard.isVisible());
  const keyboardHiddenAt = useRef<number | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [keyboard, setKeyboardState] = useState<KeyboardFrame>(NO_KEYBOARD);
  // The listeners read the frame from this ref, which every write updates at
  // once: a keyboardDidShow and a Dimensions change can arrive in the same
  // batch, before React renders, and the second must see the first's frame.
  const keyboardRef = useRef(keyboard);
  const setKeyboard = (frame: KeyboardFrame) => {
    keyboardRef.current = frame;
    setKeyboardState(frame);
  };
  const [rootHeight, setRootHeight] = useState(0);
  const liftsForKeyboard = avoidKeyboard && Platform.OS !== 'ios';

  // A keyboard event that arrives after the sheet closed does not carry over
  // to the next time it opens.
  useEffect(() => {
    if (!visible) setKeyboard(NO_KEYBOARD);
  }, [visible]);

  useEffect(() => {
    if (!liftsForKeyboard) return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      if (!visibleRef.current) return setKeyboard(NO_KEYBOARD);
      setKeyboard({
        height: keyboardInset(e),
        window: geometry(Dimensions.get('window')),
        screen: geometry(Dimensions.get('screen')),
      });
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(NO_KEYBOARD));
    const dims = Dimensions.addEventListener('change', ({ window, screen }) => {
      const frame = keyboardRef.current;
      if (frame.height === 0) return;
      if (sameGeometry(frame.window, geometry(window)) && sameGeometry(frame.screen, geometry(screen))) return;
      // The frame belongs to the old window: no new keyboardDidShow will come
      // while the keyboard stays open, so close it.
      setKeyboard(NO_KEYBOARD);
      Keyboard.dismiss();
    });
    return () => {
      show.remove();
      hide.remove();
      dims?.remove?.();
    };
  }, [liftsForKeyboard]);

  const onRootLayout = (e: LayoutChangeEvent) => setRootHeight(e.nativeEvent.layout.height);

  const androidInset = liftsForKeyboard
    ? Math.min(keyboard.height, rootHeight > 0 ? rootHeight : Infinity)
    : 0;
  const keyboardUp = androidInset > 0;
  // With the keyboard up the panel may use the whole window below the status
  // bar (its white runs behind the keyboard as padding), drops the handle and
  // keeps only a small gap, so a short window still leaves the form room to
  // scroll. Without it, the usual 88% cap and safe-area padding.
  const panelMaxHeight = keyboardUp
    ? (rootHeight > 0 ? Math.max(0, rootHeight - insets.top) : '100%' as const)
    : liftsForKeyboard && rootHeight > 0
      ? PANEL_MAX_SHARE * rootHeight
      : `${PANEL_MAX_SHARE * 100}%` as const;
  const panelPaddingBottom = keyboardUp
    ? androidInset + insets.bottom + KEYBOARD_GAP
    : Math.max(insets.bottom, 16) + 12;

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', () => {
      keyboardVisible.current = true;
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      keyboardVisible.current = false;
      keyboardHiddenAt.current = Date.now();
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const handleRequestClose = () => {
    if (!onClose) return;
    // Android can deliver keyboardDidHide before onRequestClose for the same Back.
    if (!shouldSheetCloseOnBack({
      keyboardVisible: keyboardVisible.current || Keyboard.isVisible(),
      keyboardHiddenAt: keyboardHiddenAt.current,
      now: Date.now(),
    })) {
      Keyboard.dismiss();
      return;
    }
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose ? handleRequestClose : undefined}
    >
      {/* KeyboardAvoidingView lifts the sheet above the keyboard on iOS. On
          Android the Modal's window is edge-to-edge and never resized, so a
          sheet with fields passes avoidKeyboard (see the prop). */}
      <KeyboardAvoidingView
        testID="bottom-sheet-root"
        style={{ flex: 1, justifyContent: 'flex-end' }}
        onLayout={liftsForKeyboard ? onRootLayout : undefined}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Backdrop */}
        <Pressable
          className="absolute inset-0 bg-black/50"
          accessible={!!onClose}
          accessibilityRole={onClose ? 'button' : undefined}
          accessibilityLabel={onClose ? t('close') : undefined}
          onPress={onClose}
        />

        {/* Content — capped at 88% height so a tall sheet (search results,
            long forms) never exceeds the viewport, and padded for the bottom
            safe area / gesture bar so the last button isn't on the edge.
            Dark: the brand's navy page color (cubanDark paper, TG-101), darker
            than the #171717 it replaces, so every text on it gains contrast and
            a Card inside it (elev1) still stands out. */}
        <View
          testID="bottom-sheet-panel"
          className={`bg-white dark:bg-cuban-dark-paper rounded-t-2xl px-5 ${className ?? ''}`}
          style={{
            // Only when there is one: on a phone, the key with undefined takes away the color of the class,
            // and the sheet is left with no background.
            ...(panelColor ? { backgroundColor: panelColor } : null),
            maxHeight: panelMaxHeight,
            paddingTop: keyboardUp ? KEYBOARD_GAP : 16,
            paddingBottom: panelPaddingBottom,
          }}
        >
          {/* Handle bar (decorative: dropped while the keyboard needs the room) */}
          {!keyboardUp && (
            <View className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700 self-center mb-4" />
          )}
          {/* Keep the same scroll parent with or without the IME. Adding it
              on keyboardDidShow would remount the focused field (TG-405). iOS too:
              the panel is capped at 88 % there as well, and on a 375 x 667 iPhone
              the button that sends a form was under its edge (review of #2096). */}
          {Platform.OS !== 'web' && avoidKeyboard && !hasFormScrollView(children) ? (
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {children}
            </ScrollView>
          ) : children}
          {footer ? (
            <View testID="bottom-sheet-footer" className="border-t border-neutral-200 dark:border-white/[0.12] pt-3">
              {footer}
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
