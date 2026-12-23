import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BottomSheetLib, {
  BottomSheetScrollView,
  BottomSheetBackdrop,
  BottomSheetFooter,
  BottomSheetHandle,
  type BottomSheetBackdropProps,
  type BottomSheetBackgroundProps,
  type BottomSheetFooterProps,
  type BottomSheetHandleProps,
} from '@gorhom/bottom-sheet';
import { useTranslation } from '@tricigo/i18n';
import { cubanDark } from '@tricigo/theme';
import { onKeyboardShown, revealFocusedField, withFocusedField, type ShownKeyboard } from './useRevealFocusedField';

/** Left free under a field of the sheet: the button that sends it (the delivery code's "Validar código"). */
const BUTTON_UNDER_FIELD = 92;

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
  /**
   * Pinned to the bottom of the visible sheet at every snap point, above the
   * content, which scrolls clear of it. For an action that must stay in view
   * however far the sheet is dragged (the step's action of the driver's trip,
   * TG-78). Nothing changes for a sheet that leaves it undefined.
   */
  footer?: React.ReactNode;
  /**
   * Room left free above the sheet when it is pulled all the way up, in pixels
   * (gorhom's topInset; percentage snap points are of the height below it). For a
   * screen with a floating header over the map: the driver's trip sheet went up
   * behind the logo, the language and the bell (TG-96 point 12). Default 0.
   */
  topInset?: number;
  /**
   * Native: the tallest the rest gorhom adds by itself may be, in points. It is as tall as the
   * content, up to the whole container by default, whatever `snapPoints` says (TG-8: on the
   * driver's home it went over the header and the map's logo).
   */
  maxDynamicContentSize?: number;
  /**
   * Web only: the panel's rendered height, each time it changes. On native the
   * sheet's height is its snap point (`onChange`); on the web it is the panel's
   * content, up to 85 % of the screen (TG-8: the map's ornaments sit above it).
   */
  onWebHeight?: (height: number) => void;
  /**
   * The measured height of the pinned footer, safe area included, each time it
   * changes: for a screen whose lowest snap point has to hold all of it (the
   * driver's trip sheet with the arrival wait above the step action, TG-160).
   */
  onFooterHeight?: (height: number) => void;
}

interface FooterState {
  node: React.ReactNode;
  background: string;
  bottomPad: number;
  onHeight: (height: number) => void;
}

// The footer's content reaches gorhom's footer through a context, so the component
// handed to the library is the same on every render: an inline one would be a new
// component type each time, remounting the footer (and its buttons) on every render.
const FooterContext = createContext<FooterState | null>(null);

function hasContent(node: React.ReactNode): boolean {
  return node !== null && node !== undefined && node !== false;
}

/**
 * TG-369: the library announces its background, its content and its handle to a screen reader, the
 * three of them in English ("Bottom Sheet" twice, "Bottom sheet handle"). The background is only
 * paint, and what the content holds is read on its own, so only the handle keeps a name.
 * Both live at module level: a new component type on each render would remount them.
 */
function SheetBackground({ pointerEvents, style }: BottomSheetBackgroundProps) {
  return <View pointerEvents={pointerEvents} accessible={false} style={[styles.background, style]} />;
}

function SheetHandle(props: BottomSheetHandleProps) {
  const { t } = useTranslation('common');
  return (
    <BottomSheetHandle
      {...props}
      accessibilityLabel={t('sheet.handle_label')}
      accessibilityHint={t('sheet.handle_hint')}
    />
  );
}

function SheetFooter(props: BottomSheetFooterProps) {
  const state = useContext(FooterContext);
  if (!state || !hasContent(state.node)) return null;
  return (
    <BottomSheetFooter {...props}>
      <View
        testID="sheet-footer"
        onLayout={(e) => state.onHeight(e.nativeEvent.layout.height)}
        style={[styles.footer, { paddingBottom: 8 + state.bottomPad, backgroundColor: state.background }]}
      >
        {state.node}
      </View>
    </BottomSheetFooter>
  );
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
  footer,
  topInset = 0,
  maxDynamicContentSize,
  onWebHeight,
  onFooterHeight,
}: DraggableSheetProps) {
  const internalRef = useRef<BottomSheetLib>(null);
  const ref = sheetRef ?? internalRef;
  const insets = useSafeAreaInsets();
  const bottomPad = bottomSafeArea ? insets.bottom : 0;

  const isDark = theme === 'dark';
  // Dark: the brand's navy page color (cubanDark, TG-101), also under the footer.
  const sheetColor = isDark ? cubanDark.bg.paper : '#FFFFFF';
  const withFooter = hasContent(footer);
  const [footerHeight, setFooterHeightState] = useState(0);
  const onFooterHeightRef = useRef(onFooterHeight);
  onFooterHeightRef.current = onFooterHeight;
  const setFooterHeight = useCallback((height: number) => {
    setFooterHeightState(height);
    onFooterHeightRef.current?.(height);
  }, []);
  // The footer covers the bottom of the sheet (safe area included): the content
  // needs room to scroll its last row above it.
  const contentBottomPad = withFooter ? footerHeight + 16 : 24 + bottomPad;
  const footerState = useMemo<FooterState>(
    () => ({ node: footer, background: sheetColor, bottomPad, onHeight: setFooterHeight }),
    [footer, sheetColor, bottomPad, setFooterHeight],
  );

  // Dark: the brand's navy page color and its opaque border (cubanDark, TG-101).
  // Paper, not elev1: it is darker than the #141418 it replaces, so the trip
  // texts on it gain contrast (the map tertiary text #6B7F8F goes from 4.42 to
  // 4.64:1; on elev1 it would drop to 4.29:1), and the cards on it stand out.
  const backgroundStyle = useMemo(
    () => ({
      backgroundColor: sheetColor,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      ...(isDark
        ? { borderColor: cubanDark.border, borderWidth: StyleSheet.hairlineWidth }
        : { shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.08, shadowRadius: 12, elevation: 8 }),
    }),
    [isDark, sheetColor],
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

  // iOS: a field of the sheet above the keyboard (TG-150). While the sheet is half
  // open its list is locked at the start and undoes any scroll, so the sheet opens
  // in full first and the field is brought up once it got there.
  const listRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const keyboardToClear = useRef<ShownKeyboard | null>(null);
  const reveal = useCallback((keyboard: ShownKeyboard) => {
    revealFocusedField(keyboard, listRef.current, contentRef.current, BUTTON_UNDER_FIELD);
  }, []);
  useEffect(() => {
    if (Platform.OS !== 'ios' || !scrollable) return;
    return onKeyboardShown((keyboard) => {
      withFocusedField(keyboard, contentRef.current, () => {
        keyboardToClear.current = keyboard;
        ref.current?.expand();
        // Already in full: the sheet does not move, so nothing else would call it.
        reveal(keyboard);
      });
    });
  }, [scrollable, ref, reveal]);

  const handleSheetChange = useCallback(
    (index: number) => {
      if (keyboardToClear.current) {
        reveal(keyboardToClear.current);
        keyboardToClear.current = null;
      }
      if (index === -1 && onClose) onClose();
      if (onChange) onChange(index);
    },
    [onClose, onChange, reveal],
  );

  // Web fallback: render as a fixed bottom panel if needed
  if (Platform.OS === 'web') {
    return (
      <View
        testID="sheet-web-panel"
        onLayout={onWebHeight ? (e) => onWebHeight(e.nativeEvent.layout.height) : undefined}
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
        {withFooter || scrollable ? (
          <>
            {/* The panel hides what overflows: with a footer, the content scrolls in its own
                region and the footer stays in view after it (Codex, tg78-driver-trip-v7).
                TG8-C3-07: a scrollable sheet without a footer scrolls too, or a capped
                panel cut its last actions. */}
            <ScrollView testID="sheet-web-content" style={styles.webContent} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {withFooter ? (
              <View
                testID="sheet-footer"
                onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
                style={[styles.footer, styles.webFooter, { backgroundColor: sheetColor }]}
              >
                {footer}
              </View>
            ) : null}
          </>
        ) : (
          children
        )}
      </View>
    );
  }

  return (
    <FooterContext.Provider value={footerState}>
      <BottomSheetLib
        ref={ref}
        snapPoints={snapPoints}
        index={initialIndex}
        // null, not undefined: undefined brings back the library's "Bottom Sheet". On iOS an
        // accessible container would also hide its buttons from VoiceOver.
        accessible={false}
        accessibilityLabel={null}
        accessibilityRole={null}
        backgroundComponent={SheetBackground}
        backgroundStyle={backgroundStyle}
        handleComponent={SheetHandle}
        handleIndicatorStyle={handleIndicatorStyle}
        backdropComponent={enablePanDownToClose ? renderBackdrop : undefined}
        footerComponent={withFooter ? SheetFooter : undefined}
        enablePanDownToClose={enablePanDownToClose}
        onChange={handleSheetChange}
        style={style}
        topInset={topInset}
        maxDynamicContentSize={maxDynamicContentSize}
        animateOnMount
      >
        {scrollable ? (
          <BottomSheetScrollView
            ref={listRef as never}
            // iOS only: room to scroll a field of the sheet above the keyboard.
            automaticallyAdjustKeyboardInsets
            // "Validar código" answers the first tap, with the keyboard open.
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.scrollContent, { paddingBottom: contentBottomPad }]}
          >
            <View ref={contentRef}>{children}</View>
          </BottomSheetScrollView>
        ) : (
          <View style={[styles.content, { paddingBottom: withFooter ? footerHeight : bottomPad }]}>
            {children}
          </View>
        )}
      </BottomSheetLib>
    </FooterContext.Provider>
  );
}

const styles = StyleSheet.create({
  // The library's own default background; backgroundStyle goes over it.
  background: {
    backgroundColor: 'white',
    borderRadius: 15,
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
  },
  scrollContent: {
    paddingHorizontal: 20,
    // paddingBottom is always provided inline: 24 + the optional safe-area pad, or
    // the footer's height when there is one.
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 8,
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
  webContent: {
    flexGrow: 0,
    flexShrink: 1,
  },
  webFooter: {
    flexShrink: 0,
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
