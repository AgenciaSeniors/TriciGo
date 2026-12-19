import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, Modal, Keyboard, KeyboardAvoidingView, Platform, StyleSheet, Dimensions, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { shouldSheetCloseOnBack } from '@tricigo/utils';
import { keyboardInset, keyboardTopNow, sheetKeyboardInset } from './keyboardInset';

/** Share of the space above the keyboard the panel may take. */
const PANEL_MAX_SHARE = 0.88;

interface KeyboardFrame {
  height: number;
  top: number | null;
  /** Screen height when the frame was reported. */
  screenHeight: number;
}

const NO_KEYBOARD: KeyboardFrame = { height: 0, top: null, screenHeight: 0 };

function currentScreenHeight(): number {
  const height = Dimensions.get('screen')?.height;
  return typeof height === 'number' && Number.isFinite(height) ? height : 0;
}

export interface BottomSheetProps {
  visible: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  className?: string;
  /**
   * Android: lift the sheet by the keyboard's reported height while it is up
   * (TG-327). Opt-in: an Android Modal is not resized for the keyboard under
   * edge-to-edge, so a field near the bottom stayed under it. Only what the
   * keyboard covers of the root as measured now is reserved
   * (sheetKeyboardInset). iOS keeps its KeyboardAvoidingView padding, so the
   * inset is counted only once there.
   */
  avoidKeyboard?: boolean;
}

export function BottomSheet({
  visible,
  onClose,
  children,
  className,
  avoidKeyboard = false,
}: BottomSheetProps) {
  const { t } = useTranslation('common');
  const insets = useSafeAreaInsets();
  const keyboardVisible = useRef(Keyboard.isVisible());
  const keyboardHiddenAt = useRef<number | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  // The keyboard frame of the last keyboardDidShow, with the screen height it
  // was reported against. Android sends keyboardDidShow only when the IME
  // appears, not when a rotation moves it (ReactRootView.checkForKeyboardEvents),
  // so keyboardTopNow re-anchors this frame to the current screen.
  const [keyboard, setKeyboard] = useState<KeyboardFrame>(NO_KEYBOARD);
  const [screenHeight, setScreenHeight] = useState(() => currentScreenHeight());
  const [rootHeight, setRootHeight] = useState(0);
  // Where the root ends in the window, measured after every layout and every
  // keyboard frame, so the order of the two never matters (TG-327).
  const [rootBottom, setRootBottom] = useState<number | null>(null);
  const frameRef = useRef<View>(null);
  const liftsForKeyboard = avoidKeyboard && Platform.OS !== 'ios';

  const measureRoot = () => {
    frameRef.current?.measureInWindow?.((_x, y, _w, h) => {
      if (h > 0 && Number.isFinite(y)) setRootBottom(y + h);
    });
  };

  // A keyboard event that arrives after the sheet closed does not carry over
  // to the next time it opens.
  useEffect(() => {
    if (!visible) setKeyboard(NO_KEYBOARD);
  }, [visible]);

  useEffect(() => {
    if (!liftsForKeyboard) return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      if (!visibleRef.current) return setKeyboard(NO_KEYBOARD);
      const top = e?.endCoordinates?.screenY;
      const screen = currentScreenHeight();
      setScreenHeight(screen);
      setKeyboard({ height: keyboardInset(e), top: typeof top === 'number' ? top : null, screenHeight: screen });
      measureRoot();
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(NO_KEYBOARD));
    // A rotation also lays the root out again (onLayout re-measures it).
    const dims = Dimensions.addEventListener('change', ({ screen }) => {
      setScreenHeight(screen?.height ?? currentScreenHeight());
    });
    return () => {
      show.remove();
      hide.remove();
      dims?.remove?.();
    };
  }, [liftsForKeyboard]);

  const onRootLayout = (e: LayoutChangeEvent) => {
    setRootHeight(e.nativeEvent.layout.height);
    measureRoot();
  };

  const androidInset = liftsForKeyboard
    ? Math.min(
      sheetKeyboardInset({
        keyboardHeight: keyboard.height,
        keyboardTop: keyboardTopNow({ top: keyboard.top, screenHeightThen: keyboard.screenHeight, screenHeightNow: screenHeight }),
        rootBottom,
      }),
      rootHeight > 0 ? rootHeight : Infinity,
    )
    : 0;
  // The panel's white runs behind the keyboard (the inset is its padding), so
  // its cap is the share of the space above the keyboard plus that inset.
  const panelMaxHeight = liftsForKeyboard && rootHeight > 0
    ? PANEL_MAX_SHARE * (rootHeight - androidInset) + androidInset
    : `${PANEL_MAX_SHARE * 100}%` as const;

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
      {/* KeyboardAvoidingView lifts the sheet above the keyboard so inputs
          and bottom action buttons stay reachable (critical on iOS — Android
          relies on adjustResize, and callers also dismiss the keyboard before
          showing an action step). */}
      <KeyboardAvoidingView
        testID="bottom-sheet-root"
        style={{ flex: 1, justifyContent: 'flex-end' }}
        onLayout={liftsForKeyboard ? onRootLayout : undefined}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {liftsForKeyboard && (
          <View ref={frameRef} testID="bottom-sheet-frame" pointerEvents="none" style={StyleSheet.absoluteFill} />
        )}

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
          className={`bg-white dark:bg-cuban-dark-paper rounded-t-2xl px-5 pt-4 ${className ?? ''}`}
          style={{ maxHeight: panelMaxHeight, paddingBottom: Math.max(insets.bottom, 16) + 12 + androidInset }}
        >
          {/* Handle bar */}
          <View className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700 self-center mb-4" />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
