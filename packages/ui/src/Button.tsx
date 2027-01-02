import React from 'react';
import {
  View,
  ActivityIndicator,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { PlainText as Text } from './PlainText';
import { useColorScheme } from 'nativewind';
import { colors, cubanDark } from '@tricigo/theme';
import { PressSink } from './motion';

export interface ButtonProps extends Omit<PressableProps, 'children'> {
  title: string;
  /**
   * The label and the spinner over a background given in `style`, when the variant's color does not
   * read on it. The disabled palette takes precedence.
   */
  labelColor?: string;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  fullWidth?: boolean;
  /** Force dark-background styling (dark active states, light text for ghost) */
  forceDark?: boolean;
  /** Use the light disabled palette on a fixed light surface. */
  forceLight?: boolean;
  /**
   * What is missing for the button to work, shown under it while it is disabled
   * ("Elige una categoría"). Screen readers read it as the button's hint and
   * Android announces it when it changes. Hidden while the button is enabled or
   * loading. Without it the button renders exactly as before, with no wrapper.
   * With it the button sits in a wrapper `View` (full width with `fullWidth`):
   * pass a string every render, empty when nothing is missing, so the wrapper
   * stays, and put layout such as `flex-1` on a parent, not in `className`.
   */
  disabledReason?: string;
}

/**
 * A disabled button uses opaque quiet colors (TG-100): greys in light, the brand's navy in dark
 * (TG-101). The label passes 4.5:1 on the fill and, for outline and ghost, on the app surfaces.
 * Applied as inline style so it wins over the variant classes and a caller's className.
 */
export const buttonDisabledColors = {
  light: { fill: colors.neutral[200], border: colors.neutral[300], label: colors.neutral[600] },
  dark: { fill: cubanDark.border, border: cubanDark.accent.duskDeep, label: colors.neutral[400] },
} as const;

const variantStyles = {
  primary: {
    container: 'bg-primary-500 active:bg-primary-600',
    text: 'text-neutral-950',
  },
  secondary: {
    container: 'bg-neutral-900 active:bg-neutral-800 dark:bg-neutral-100 dark:active:bg-neutral-200',
    text: 'text-white dark:text-neutral-900',
  },
  outline: {
    container: 'border-2 border-primary-500 bg-transparent active:bg-primary-50',
    text: 'text-primary-700 dark:text-primary-500',
  },
  ghost: {
    container: 'bg-transparent active:bg-neutral-100 dark:active:bg-white/10',
    text: 'text-neutral-900 dark:text-neutral-100',
  },
  // The red of the SOS button: white is 4.8:1 on it, and 3.8:1 on `bg-error`.
  danger: {
    container: 'bg-red-600 active:bg-error-dark',
    text: 'text-white',
  },
} as const;

/** Dark-mode overrides for variants that have light active states */
const forceDarkVariantStyles: Partial<Record<string, { container: string; text: string }>> = {
  outline: {
    container: 'border-2 border-primary-500 bg-transparent active:bg-primary-500/20',
    text: 'text-primary-500',
  },
  ghost: {
    container: 'bg-transparent active:bg-white/10',
    text: 'text-white',
  },
};

const NOT_PRESSED: PressableStateCallbackType = { pressed: false };

const sizeStyles = {
  sm: { container: 'px-4 py-2.5 rounded-lg min-h-[40px]', text: 'text-sm font-semibold' },
  md: { container: 'px-6 py-3.5 rounded-xl min-h-[48px]', text: 'text-base font-bold' },
  lg: { container: 'px-8 py-4 rounded-2xl min-h-[56px]', text: 'text-lg font-bold' },
} as const;

export function Button({
  title,
  labelColor,
  variant = 'primary',
  size = 'md',
  loading = false,
  fullWidth = false,
  forceDark = false,
  forceLight = false,
  disabledReason,
  disabled,
  className,
  style,
  ...props
}: ButtonProps & { className?: string }) {
  const { colorScheme } = useColorScheme();
  const v = (forceDark && forceDarkVariantStyles[variant]) || variantStyles[variant];
  const s = sizeStyles[size];
  const isDisabled = !!disabled || loading;
  // Loading keeps the variant's colours and shows the spinner: it is busy, not
  // missing anything. Only a plain disabled button changes its colors.
  const looksDisabled = !!disabled && !loading;
  const isDark = forceDark || (!forceLight && colorScheme === 'dark');
  const dc = buttonDisabledColors[isDark ? 'dark' : 'light'];
  const label = looksDisabled ? dc.label : labelColor;
  const spinner = variant === 'primary' ? colors.neutral[950]
    : variant === 'outline' || variant === 'ghost' ? colors.brand.orange : colors.brand.white;
  const disabledContainer: ViewStyle | undefined = !looksDisabled
    ? undefined
    : variant === 'ghost'
      ? { backgroundColor: 'transparent' }
      : variant === 'outline'
        ? { backgroundColor: 'transparent', borderColor: dc.border }
        : { backgroundColor: dc.fill };
  // The button sinks when pressed, so its style is animated and has to be a
  // plain one: a style function is read once, not pressed.
  const callerStyle = typeof style === 'function' ? style(NOT_PRESSED) : style;
  const pressableStyle = [callerStyle as StyleProp<ViewStyle>, disabledContainer];
  const reason = looksDisabled && disabledReason?.trim() ? disabledReason.trim() : undefined;

  const button = (
    <PressSink
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      className={`
        flex-row items-center justify-center
        ${s.container} ${v.container}
        ${fullWidth ? 'w-full' : ''}
        ${className ?? ''}
      `}
      disabled={isDisabled}
      style={pressableStyle}
      {...props}
      {...(reason ? { accessibilityHint: reason } : null)}
    >
      {loading ? (
        <ActivityIndicator
          color={labelColor ?? spinner}
          size="small"
          className="mr-2"
        />
      ) : null}
      <Text
        className={`${s.text} ${v.text} text-center`}
        style={label ? { color: label } : undefined}
      >
        {title}
      </Text>
    </PressSink>
  );

  if (disabledReason === undefined) return button;

  // The same wrapper whether the reason shows or not, so the button does not
  // remount when it comes and goes. The live region (Android) says the new
  // reason when it changes; the hint above reads it with the button.
  return (
    <View className={fullWidth ? 'w-full' : undefined}>
      {button}
      <View aria-live="polite">
        {reason ? (
          <Text className="text-sm mt-2 text-center" style={{ color: dc.label }}>
            {reason}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
