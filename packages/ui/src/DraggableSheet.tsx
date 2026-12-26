import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Platform, Pressable, ScrollView } from 'react-native';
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
import { cubanDark, cubanLight } from '@tricigo/theme';
import { onKeyboardShown, revealFocusedField, withFocusedField, type ShownKeyboard } from './useRevealFocusedField';
import { Text } from './Text';

/** Left free under a field of the sheet: the button that sends it (the delivery code's "Validar código"). */
const BUTTON_UNDER_FIELD = 92;

/**
 * TG-463: a sheet that has not started to open is asked to, once a second. After OFFER_AT quiet
 * seconds the button that brings it back shows; at REMOUNT_AT it is mounted again, REMOUNTS times at
 * most. An opening under way is left alone, and after OPENING_MAX seconds the button shows: on a slow
 * phone a good one ended 5 to 13 s after the first drawing. The button counts every second, also the
 * late ones of a busy phone: it takes nothing away. Mounting again waits for quiet seconds on time.
 */
const OPEN_CHECK_MS = 1000;
const OFFER_AT = 2;
const REMOUNT_AT = 4;
const OPENING_MAX = 15;
const REMOUNTS = 2;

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
   * Web only: the panel's rendered height, each time it changes. On native the
   * sheet's height is its snap point (`onChange`); on the web it is the panel's
   * content, up to 85 % of the screen (TG-8: the map's ornaments sit above it).
   */
  onWebHeight?: (height: number) => void;
  /**
   * gorhom's dynamic sizing: on (its default) it adds a snap point of its own from the content's
   * height and sorts it in with the given ones, so the index onChange reports is not an index of
   * `snapPoints`. Pass false when the caller reads heights from that index (the driver's home
   * sheet: camera padding and recenter button, TG-110 B3). Unset keeps gorhom's default.
   */
  enableDynamicSizing?: boolean;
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

/** Puts the button that brings the sheet back under it, or takes it away. */
type Offer = (there: boolean) => void;

/**
 * TG-463: a sheet that never opens leaves the driver with the map alone: no «Llegué», chat,
 * cancel nor SOS in the middle of a trip.
 *
 * @gorhom/bottom-sheet 5.2.8 mounts the sheet closed (index -1: below the screen, and opacity 0
 * on Android) and opens it from one reaction to its snap points. That reaction leaves without
 * doing anything while `isLayoutCalculated` is false, and that flag is another reaction of the
 * same frame: when it runs after, nothing opens the sheet any more. The snap points of the trip
 * change right after the mount (its footer is measured), which sorts those reactions again.
 *
 * onChange is the proof that it opened: it is called when the opening ends. onAnimate says it
 * started, so the reaction did run: from there nothing is asked nor mounted by itself, which would
 * move the sheet under a finger or drop what the driver was writing. Without either, the sheet is
 * asked to open, and later mounted again. animateOnMount={false} is no way out: the same reaction places the sheet, and with it a
 * lost turn is never repeated.
 */
function useOpensForSure(ref: React.RefObject<BottomSheetLib | null>, initialIndex: number) {
  const [mount, setMount] = useState(0);
  const opened = useRef(false);
  const opening = useRef(false);
  /** Seconds with an opening under way. One that starts before the last ended does not begin them again. */
  const openingFor = useRef(0);
  /** Starts the checks again when they had ended: an opening can start after them. */
  const watch = useRef(() => {});
  const offer = useRef<Offer | null>(null);
  const indexRef = useRef(initialIndex);
  indexRef.current = initialIndex;

  const again = useCallback(() => {
    opened.current = false;
    opening.current = false;
    openingFor.current = 0;
    setMount((n) => n + 1);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' || indexRef.current < 0) return undefined;
    let quiet = 0;
    let asked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      const due = Date.now() + OPEN_CHECK_MS;
      timer = setTimeout(() => {
        timer = undefined;
        if (opened.current) return;
        // A second that came late says nothing: the JS thread was stuck, or the app in the
        // background, and what the sheet had to say may be waiting right behind. So it does not bring
        // a new mount nearer. The button cannot wait for that: on a phone where every second is late
        // it would never come back.
        const late = Date.now() - due > OPEN_CHECK_MS / 2;
        if (opening.current) {
          openingFor.current += 1;
          if (openingFor.current >= OPENING_MAX) offer.current?.(true);
          else wait();
          return;
        }
        if (!late) quiet += 1;
        if (quiet >= REMOUNT_AT) {
          if (mount < REMOUNTS) again();
          return;
        }
        asked += 1;
        if (asked >= OFFER_AT) offer.current?.(true);
        // Also in a late second: the library leaves when its layout is not measured yet.
        ref.current?.snapToIndex(indexRef.current);
        wait();
      }, OPEN_CHECK_MS);
    };
    watch.current = () => {
      if (timer !== undefined) return;
      openingFor.current = 0;
      wait();
    };
    wait();
    return () => {
      clearTimeout(timer);
      watch.current = () => {};
    };
  }, [mount, ref, again]);

  const onIndex = useCallback((index: number) => {
    if (index < 0) return;
    opened.current = true;
    offer.current?.(true);
  }, []);
  const onAnimate = useCallback((_from: number, to: number) => {
    if (to < 0) return;
    opening.current = true;
    if (opened.current) return;
    // It comes up after all: a button that was offered goes away until it is covered. If this opening
    // does not end either the button comes back, also when nothing was being checked any more.
    offer.current?.(false);
    watch.current();
  }, []);

  return { mount, again, onIndex, onAnimate, offer };
}

/**
 * TG-463: the way back to the panel when it is not on the screen. It is offered once the sheet
 * opened (it covers the button) or once it is late, so it never flashes while the sheet comes up.
 * It keeps that to itself: a state of the sheet would draw the whole trip again.
 */
function ShowAgain({ offer, background, ink, edge, bottomPad, onPress }: {
  offer: React.RefObject<Offer | null>;
  background: string;
  ink: string;
  edge: string;
  bottomPad: number;
  onPress: () => void;
}) {
  const { t } = useTranslation('common');
  const [there, setThere] = useState(false);
  // Before the effects of the sheet, its next sibling: it can say it opened in its first one.
  useLayoutEffect(() => {
    offer.current = setThere;
    return () => {
      offer.current = null;
    };
  }, [offer]);
  if (!there) return null;
  return (
    <Pressable
      testID="sheet-show-again"
      accessibilityRole="button"
      // A screen reader finds it under an open sheet too, on purpose: a sheet that is lost later says
      // nothing, so there is no telling the two apart, and this is the only way back. The hint says when.
      accessibilityHint={t('sheet.show_again_hint')}
      onPress={onPress}
      style={[styles.showAgain, { backgroundColor: background, paddingBottom: bottomPad, minHeight: SHOW_AGAIN_HEIGHT + bottomPad }]}
    >
      <View style={[styles.showAgainButton, { borderColor: edge }]}>
        <Text variant="body" style={{ color: ink, fontWeight: '600' }}>
          {t('sheet.show_again')}
        </Text>
      </View>
    </Pressable>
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
  onWebHeight,
  enableDynamicSizing,
  onFooterHeight,
}: DraggableSheetProps) {
  const internalRef = useRef<BottomSheetLib>(null);
  const ref = sheetRef ?? internalRef;
  const insets = useSafeAreaInsets();
  const bottomPad = bottomSafeArea ? insets.bottom : 0;
  const { mount, again, onIndex, onAnimate, offer } = useOpensForSure(ref, initialIndex);

  const isDark = theme === 'dark';
  // Dark: the brand's navy page color (cubanDark, TG-101), also under the footer.
  // Light: the page color too. In white, the driver home had a white frame around its cream card (TG-104).
  const sheetColor = isDark ? cubanDark.bg.paper : cubanLight.bg.paper;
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
      onIndex(index);
      if (keyboardToClear.current) {
        reveal(keyboardToClear.current);
        keyboardToClear.current = null;
      }
      if (index === -1 && onClose) onClose();
      if (onChange) onChange(index);
    },
    [onClose, onChange, onIndex, reveal],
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
      {/* TG-463: under the sheet, which covers it at every height. It only shows when the sheet is
          not on the screen: also when it did open and was lost later (react-native-reanimated
          4.3.0 can send it back below the screen on a render, and says nothing). */}
      {!enablePanDownToClose && (
        <ShowAgain
          offer={offer}
          background={sheetColor}
          ink={isDark ? cubanDark.ink.primary : cubanLight.ink.primary}
          edge={isDark ? cubanDark.ink.secondary : cubanLight.ink.secondary}
          bottomPad={bottomPad}
          onPress={again}
        />
      )}
      <BottomSheetLib
        key={mount}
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
        onAnimate={onAnimate}
        style={style}
        topInset={topInset}
        {...(enableDynamicSizing === undefined ? {} : { enableDynamicSizing })}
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

/** Lower than the lowest sheet (the handle and the pinned action of the trip), so it never shows beside it. */
const SHOW_AGAIN_HEIGHT = 60;

const styles = StyleSheet.create({
  showAgain: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  showAgainButton: {
    minHeight: 44,
    paddingHorizontal: 20,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
  },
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
