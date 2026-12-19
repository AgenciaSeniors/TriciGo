import React, { type ComponentProps } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from 'nativewind';
import { Text } from './Text';
import { colors } from '@tricigo/theme';

export interface StatusBadgeProps {
  label: string;
  variant: 'success' | 'error' | 'warning' | 'info' | 'neutral';
  /** Optional icon to pair with the label (accessible: never color-only) */
  icon?: ComponentProps<typeof Ionicons>['name'];
  size?: 'sm' | 'md';
  className?: string;
}

const defaultIcons = {
  success: 'checkmark-circle',
  error: 'close-circle',
  warning: 'alert-circle',
  info: 'information-circle',
  neutral: 'ellipse',
} as const;

const sizeClasses = {
  sm: 'px-2.5 py-1',
  md: 'px-3 py-1.5',
} as const;

export function StatusBadge({
  label,
  variant,
  icon,
  size = 'sm',
  className,
}: StatusBadgeProps) {
  const { colorScheme } = useColorScheme();
  // Opaque pairs keep the same contrast on any card. Inline ink takes
  // precedence over the shared Text component's default color classes.
  const palette = variant === 'neutral' ? undefined : colors[variant];
  const dark = colorScheme === 'dark';
  const backgroundColor = dark ? palette?.dark : palette?.light;
  const color = dark ? palette?.light : palette?.dark;
  const s = sizeClasses[size];
  const iconName = icon ?? defaultIcons[variant];
  const iconSize = size === 'sm' ? 12 : 14;

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      className={`flex-row items-center rounded-full ${s} ${palette ? '' : 'bg-neutral-700/60'} ${className ?? ''}`}
      style={backgroundColor ? { backgroundColor } : undefined}
    >
      <Ionicons name={iconName} size={iconSize} color={color ?? colors.neutral[400]} />
      <Text
        variant="badge"
        className={color ? 'ml-1' : 'ml-1 text-neutral-400'}
        style={color ? { color } : undefined}
      >
        {label}
      </Text>
    </View>
  );
}
