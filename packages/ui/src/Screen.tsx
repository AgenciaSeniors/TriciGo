import React, { useRef } from 'react';
import {
  View,
  StatusBar,
  ScrollView,
  type ViewProps,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import { cubanDark, SCREEN_GUTTER } from '@tricigo/theme';
import { useColorScheme } from 'nativewind';
import { useAndroidKeyboardInset } from './KeyboardAwareView';
import { useRevealFocusedField } from './useRevealFocusedField';

const GUTTER = { paddingHorizontal: SCREEN_GUTTER } as const;

/**
 * Safe-area edges for a screen whose content handles the bottom itself: its own
 * list ends with the bottom inset, or it rests on a visible tab bar, which already
 * covers the home indicator (TG-99).
 */
export const SCREEN_EDGES_NO_BOTTOM: ReadonlyArray<Edge> = ['top', 'left', 'right'];

/**
 * Android says how tall the keyboard is when it opens, not when it changes: going from a
 * field of numbers to one of letters, Gboard grows about this much (dp).
 */
const TALLER_KEYBOARD = 44;

export interface ScreenProps extends ViewProps {
  /**
   * Use scroll view for scrollable content. Without `edges`, the scroll view
   * runs to the bottom edge and its content ends with the bottom inset, so the
   * last card shows whole instead of being cut 34 pt above the edge (TG-99).
   */
  scroll?: boolean;
  /** Status bar style */
  statusBarStyle?: 'light-content' | 'dark-content';
  /** Background color variant.
   *
   * - `white`: legacy default. Pure white in light, navy paper in dark.
   * - `neutral`: subtle gray base. neutral-50 light / neutral-950 dark.
   * - `cuban`: Cuban Modern paper — warm cream (#FFFBF5) in light,
   *   deep navy (#0A0E1A) in dark. Use for any client app screen
   *   that should match the home aesthetic (passenger sub-pages,
   *   profile, wallet, rides). Identical contrast to `white` but
   *   with the warmer brand-aligned palette.
   * - `dark` / `mapDark` / `lightPrimary`: legacy fixed palettes.
   */
  bg?: 'white' | 'neutral' | 'dark' | 'mapDark' | 'lightPrimary' | 'cuban';
  /** Add the screen's side margin (SCREEN_GUTTER, 20 pt) */
  padded?: boolean;
  /**
   * Safe-area edges to pad. All four by default. A screen whose content pads
   * the home indicator itself leaves out 'bottom', so its list runs to the
   * bottom edge instead of stopping 34 pt above it.
   */
  edges?: ReadonlyArray<Edge>;
  /** Optional RefreshControl for pull-to-refresh (requires scroll=true) */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  refreshControl?: React.ReactElement<any>;
}

const bgClasses = {
  white: 'bg-white dark:bg-cuban-dark-paper',
  neutral: 'bg-neutral-50 dark:bg-neutral-950',
  dark: 'bg-[#0d0d1a]',
  mapDark: 'bg-[#0a0a0f]',
  lightPrimary: 'bg-[#F8FAFC]',
  cuban: 'bg-cuban-paper dark:bg-cuban-dark-paper',
} as const;

export function Screen({
  scroll = false,
  statusBarStyle = 'dark-content',
  bg = 'white',
  padded = true,
  refreshControl,
  edges,
  className,
  children,
  ...props
}: ScreenProps & { className?: string }) {
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const keyboard = useAndroidKeyboardInset(contentRef, scroll);

  // TG-104: one side margin for every screen of both apps, the home's 20 pt.
  // Inline, so a class on the screen cannot win over it by stylesheet order.
  const { style, ...viewProps } = props;
  const content = (
    <View
      ref={contentRef}
      className={`flex-1 ${className ?? ''}`}
      style={[padded ? GUTTER : null, style]}
      {...viewProps}
    >
      {children}
    </View>
  );

  // Sync StatusBar with the active theme so the Android status-bar
  // strip never lags behind the rest of the screen during a theme
  // toggle. For `cuban` we mirror the cubanLight/cubanDark paper
  // colors; for `white` / `neutral` we follow the resolved scheme.
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';

  const insets = useSafeAreaInsets();

  // TG-99: a scroll screen leaves the bottom edge to its content, which ends
  // with the inset. A fixed layout keeps the edge, so a button at its foot stays
  // above the home indicator. Given `edges`, the screen's content owns the bottom.
  const scrollOwnsBottom = scroll && edges === undefined;
  const safeEdges = scrollOwnsBottom ? SCREEN_EDGES_NO_BOTTOM : edges;

  // Android makes no room for the keyboard, and with edge to edge the window does not get
  // shorter: the end of a form stayed under it (TG-479). Its number leaves out the navigation
  // bar, which the keyboard covers too.
  const keyboardRoom = keyboard > 0 ? keyboard + TALLER_KEYBOARD : 0;
  const revealField = useRevealFocusedField(scrollRef, contentRef, keyboard > 0 ? keyboardRoom + insets.bottom : 0);

  let statusBarBg: string | undefined;
  let resolvedBarStyle: 'light-content' | 'dark-content' = statusBarStyle;
  if (bg === 'dark') {
    statusBarBg = '#111111';
    resolvedBarStyle = 'light-content';
  } else if (bg === 'mapDark') {
    statusBarBg = '#0a0a0f';
    resolvedBarStyle = 'light-content';
  } else if (bg === 'cuban') {
    statusBarBg = isDark ? '#0A0E1A' : '#FFFBF5';
    resolvedBarStyle = isDark ? 'light-content' : 'dark-content';
  } else if (bg === 'white' || bg === 'neutral') {
    statusBarBg = isDark ? (bg === 'white' ? cubanDark.bg.paper : '#0A0A0A') : undefined;
    resolvedBarStyle = isDark ? 'light-content' : statusBarStyle;
  }

  return (
    <SafeAreaView className={`flex-1 ${bgClasses[bg]}`} edges={safeEdges}>
      <StatusBar
        barStyle={resolvedBarStyle}
        backgroundColor={statusBarBg}
      />
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: (scrollOwnsBottom ? insets.bottom : 0) + keyboardRoom }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // iOS only: the line being typed in scrolls above the keyboard, and the
          // end of the form can be reached with it open (TG-150). The rest of the
          // field: useRevealFocusedField. Android: keyboardRoom.
          automaticallyAdjustKeyboardInsets
          onFocus={revealField}
          refreshControl={refreshControl}
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}
