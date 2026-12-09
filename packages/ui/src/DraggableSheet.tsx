import React, { useCallback, useMemo, useRef } from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BottomSheetLib, {
  BottomSheetScrollView,
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { cubanDark } from '@tricigo/theme';

export interface DraggableSheetProps {
  /** Snap points as percentages or pixel values, e.g. ['25%', '50%', '90%'] */
  snapPoints: (string | number)[];
  /** Initial snap point index (default: 1 = middle) */
  initialIndex?: number;
  /** Sheet content */
  children: React.ReactNode;
  /** Visual theme */
  theme?: 'dark' | 'light';
  /** Allow swiping down to close */
  enablePanDownToClose?: boolean;
  /** Called when sheet is dismissed */
  onClose?: () => void;
  /** Enable scrollable content inside the sheet */
  scrollable?: boolean;
  /** Additional style for the sheet container */
  style?: object;
  /** Ref to control the sheet programmatically */
  sheetRef?: React.RefObject<BottomSheetLib | null>;
  /** Called when snap point changes */
  onChange?: (index: number) => void;
  /**
   * Pad the content by the bottom safe-area inset. Enable ONLY when the
   * sheet reaches the physical bottom edge of the screen (tab bar hidden,
   * e.g. the driver's active-trip view) — otherwise the last row sits under
   * the iPhone home indicator / Android gesture bar. Leave off for sheets
   * that rest on a visible tab bar (it already absorbs the inset).
   */
  bottomSafeArea?: boolean;
}

/**
 * Gesture-driven draggable bottom sheet with TriciGo theming.
 * Wraps @gorhom/bottom-sheet with consistent styling.
 */
export function DraggableSheet({
  snapPoints,
  initialIndex = 1,
  children,
  theme = 'dark',
  enablePanDownToClose = false,
  onClose,
  scrollable = false,
  style,
  sheetRef,
  onChange,
  bottomSafeArea = false,
}: DraggableSheetProps) {
  const internalRef = useRef<BottomSheetLib>(null);
  const ref = sheetRef ?? internalRef;
  const insets = useSafeAreaInsets();
  const bottomPad = bottomSafeArea ? insets.bottom : 0;

  const isDark = theme === 'dark';

  // Dark: the brand's navy page color and its opaque border (cubanDark, TG-101).
  // Paper, not elev1: it is darker than the #141418 it replaces, so the trip
  // texts on it gain contrast (the map tertiary text #6B7F8F goes from 4.42 to
  // 4.64:1; on elev1 it would drop to 4.29:1), and the cards on it stand out.
  const backgroundStyle = useMemo(
    () => ({
      backgroundColor: isDark ? cubanDark.bg.paper : '#FFFFFF',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      ...(isDark
        ? { borderColor: cubanDark.border, borderWidth: StyleSheet.hairlineWidth }
        : { shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.08, shadowRadius: 12, elevation: 8 }),
    }),
    [isDark],
  );

  const handleIndicatorStyle = useMemo(
    () => ({
      backgroundColor: isDark ? 'rgba(255,255,255,0.2)' : '#CBD5E1',
      width: 40,
      height: 4,
      borderRadius: 2,
    }),
    [isDark],
  );

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        opacity={isDark ? 0.3 : 0.15}
        pressBehavior={enablePanDownToClose ? 'close' : 'none'}
      />
    ),
    [isDark, enablePanDownToClose],
  );

  const handleSheetChange = useCallback(
    (index: number) => {
      if (index === -1 && onClose) onClose();
      if (onChange) onChange(index);
    },
    [onClose, onChange],
  );

  // Web fallback: render as a fixed bottom panel if needed
  if (Platform.OS === 'web') {
    return (
      <View
        style={[
          styles.webSheet,
          {
            backgroundColor: isDark ? cubanDark.bg.paper : '#FFFFFF',
            borderColor: isDark ? cubanDark.border : '#E2E8F0',
          },
          style,
        ]}
      >
        {/* Handle bar */}
        <View style={styles.webHandleContainer}>
          <View
            style={[
              styles.webHandle,
              { backgroundColor: isDark ? 'rgba(255,255,255,0.2)' : '#CBD5E1' },
            ]}
          />
        </View>
        {children}
      </View>
    );
  }

  return (
    <BottomSheetLib
      ref={ref}
      snapPoints={snapPoints}
      index={initialIndex}
      backgroundStyle={backgroundStyle}
      handleIndicatorStyle={handleIndicatorStyle}
      backdropComponent={enablePanDownToClose ? renderBackdrop : undefined}
      enablePanDownToClose={enablePanDownToClose}
      onChange={handleSheetChange}
      style={style}
      animateOnMount
    >
      {scrollable ? (
        <BottomSheetScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 24 + bottomPad }]}
        >
          {children}
        </BottomSheetScrollView>
      ) : (
        <View style={[styles.content, { paddingBottom: bottomPad }]}>{children}</View>
      )}
    </BottomSheetLib>
  );
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    paddingHorizontal: 20,
  },
  scrollContent: {
    paddingHorizontal: 20,
    // paddingBottom is always provided inline (24 + optional safe-area pad).
  },
  webSheet: {
    position: 'absolute' as const,
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    maxHeight: '85%',
    overflow: 'hidden' as const,
    // Web-specific shadow
    ...(Platform.OS === 'web'
      ? { boxShadow: '0 -4px 24px rgba(0,0,0,0.12)' }
      : {}),
  },
  webHandleContainer: {
    alignItems: 'center' as const,
    paddingTop: 12,
    paddingBottom: 8,
  },
  webHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
  },
});
