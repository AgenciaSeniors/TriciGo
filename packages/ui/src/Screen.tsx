import React, { useRef } from 'react';
import {
  View,
  StatusBar,
  ScrollView,
  type ViewProps,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { useColorScheme } from 'nativewind';
import { useRevealFocusedField } from './useRevealFocusedField';

export interface ScreenProps extends ViewProps {
  /** Use scroll view for scrollable content */
  scroll?: boolean;
  /** Status bar style */
  statusBarStyle?: 'light-content' | 'dark-content';
  /** Background color variant.
   *
   * - `white`: legacy default. Pure white in light, neutral-900 in dark.
   * - `neutral`: subtle gray base. neutral-50 light / neutral-950 dark.
   * - `cuban`: Cuban Modern paper — warm cream (#FFFBF5) in light,
   *   deep navy (#0A0E1A) in dark. Use for any client app screen
   *   that should match the home aesthetic (passenger sub-pages,
   *   profile, wallet, rides). Identical contrast to `white` but
   *   with the warmer brand-aligned palette.
   * - `dark` / `mapDark` / `lightPrimary`: legacy fixed palettes.
   */
  bg?: 'white' | 'neutral' | 'dark' | 'mapDark' | 'lightPrimary' | 'cuban';
  /** Add horizontal padding */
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
  white: 'bg-white dark:bg-neutral-900',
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
  useRevealFocusedField(scrollRef, contentRef);

  const content = (
    <View
      ref={contentRef}
      className={`flex-1 ${padded ? 'px-4' : ''} ${className ?? ''}`}
      {...props}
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
    statusBarBg = isDark ? (bg === 'white' ? '#171717' : '#0A0A0A') : undefined;
    resolvedBarStyle = isDark ? 'light-content' : statusBarStyle;
  }

  return (
    <SafeAreaView className={`flex-1 ${bgClasses[bg]}`} edges={edges}>
      <StatusBar
        barStyle={resolvedBarStyle}
        backgroundColor={statusBarBg}
      />
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // iOS only: the line being typed in scrolls above the keyboard, and the
          // end of the form can be reached with it open (TG-150). The rest of the
          // field: useRevealFocusedField.
          automaticallyAdjustKeyboardInsets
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
