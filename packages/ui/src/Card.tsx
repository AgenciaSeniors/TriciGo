import React from 'react';
import { View, type ViewProps, type ViewStyle } from 'react-native';
import { useColorScheme } from 'nativewind';
import { cubanDark } from '@tricigo/theme';

export interface CardProps extends ViewProps {
  variant?: 'elevated' | 'outlined' | 'filled' | 'surface';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  /** Force dark background mode (dark card on dark bg) */
  forceDark?: boolean;
  /** Theme override: 'light' forces white bg, 'dark' forces dark bg, 'auto' follows system (default) */
  theme?: 'light' | 'dark' | 'auto';
}

// Dark: the brand's navy card surface and its opaque border (cubanDark elev1
// and border, TG-101), instead of the gray #262626 that sat on the navy page.
// Both sort before the old dark classes, so a caller's own dark: color that
// already won still wins (see apps/driver/src/__tests__/cardTints.test.ts).
const variantClasses = {
  elevated: 'bg-white dark:bg-cuban-dark-elev1 rounded-2xl shadow-lg border border-transparent dark:border-cuban-dark-border',
  outlined: 'bg-white dark:bg-cuban-dark-elev1 rounded-2xl border border-neutral-200 dark:border-cuban-dark-border',
  filled: 'bg-neutral-50 dark:bg-cuban-dark-elev1 rounded-2xl',
  /** Dark premium surface card with subtle border */
  surface: 'bg-neutral-100 dark:bg-cuban-dark-elev1 rounded-2xl border border-neutral-200 dark:border-cuban-dark-border',
} as const;

/** Inline dark styles for forceDark mode (bypasses NativeWind class system) */
const forceDarkStyles: Record<string, ViewStyle> = {
  elevated: { backgroundColor: cubanDark.bg.elev1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.06)' },
  outlined: { backgroundColor: cubanDark.bg.elev1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  filled: { backgroundColor: cubanDark.bg.elev1 },
  surface: { backgroundColor: cubanDark.bg.elev1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.06)' },
};

const paddingClasses = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-6',
} as const;

/** Light theme classes: white bg, subtle border, light shadow */
const lightThemeClass = 'bg-white border border-[#E2E8F0] shadow-sm';

/**
 * A container, not one element: with `accessible` VoiceOver read the whole card as one piece and never
 * reached the buttons inside. A card with only text that has to be read at once passes `accessible` and
 * its label (readAsOnePiece.test.ts looks at who does).
 */
export function Card({
  variant = 'elevated',
  padding = 'md',
  className,
  children,
  forceDark = false,
  theme = 'auto',
  style,
  ...props
}: CardProps & { className?: string }) {
  const { colorScheme } = useColorScheme();
  const isDark = forceDark || theme === 'dark' || (theme === 'auto' && colorScheme === 'dark');
  const isLight = theme === 'light';

  const variantClass = isLight ? lightThemeClass : variantClasses[variant];
  const forceStyle = !isLight && (forceDark || theme === 'dark') ? forceDarkStyles[variant] : undefined;

  return (
    <View
      className={`
        ${variantClass}
        ${!isLight ? '' : 'rounded-2xl'}
        ${paddingClasses[padding]}
        ${className ?? ''}
      `}
      style={[forceStyle, style as ViewStyle]}
      {...props}
    >
      {children}
    </View>
  );
}
