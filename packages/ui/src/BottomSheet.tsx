import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, Modal, Keyboard, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { shouldSheetCloseOnBack } from '@tricigo/utils';
import { keyboardInset } from './keyboardInset';

export interface BottomSheetProps {
  visible: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  className?: string;
  /**
   * Android: lift the sheet by the keyboard's reported height while it is up
   * (TG-327). Opt-in: an Android Modal is not resized for the keyboard under
   * edge-to-edge, so a field near the bottom stayed under it. iOS keeps its
   * KeyboardAvoidingView padding, so the inset is counted only once there.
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
  const [androidInset, setAndroidInset] = useState(0);
  const liftsForKeyboard = avoidKeyboard && Platform.OS !== 'ios';

  // A keyboard event that arrives after the sheet closed does not carry over
  // to the next time it opens.
  useEffect(() => {
    if (!visible) setAndroidInset(0);
  }, [visible]);

  useEffect(() => {
    if (!liftsForKeyboard) return;
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setAndroidInset(visibleRef.current ? keyboardInset(e) : 0);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidInset(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [liftsForKeyboard]);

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
        style={{ flex: 1, justifyContent: 'flex-end' }}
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
          className={`bg-white dark:bg-cuban-dark-paper rounded-t-2xl px-5 pt-4 ${className ?? ''}`}
          style={{ maxHeight: '88%', paddingBottom: Math.max(insets.bottom, 16) + 12 + (liftsForKeyboard ? androidInset : 0) }}
        >
          {/* Handle bar */}
          <View className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700 self-center mb-4" />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
