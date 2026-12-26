import React, { type ComponentProps } from 'react';
import { View, Pressable } from 'react-native';
import { useColorScheme } from 'nativewind';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { IconTile, type IconTone } from './IconTile';
import { colors, stateOpacity } from '@tricigo/theme';

export interface MenuRowProps {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  /** Optional subtitle below the label */
  subtitle?: string;
  /** Optional right-side value text */
  value?: string;
  onPress?: () => void;
  /**
   * Draw the icon in the shared box (IconTile): `success`, `warning` and `error`
   * keep their colour, any other tone is the brand orange (TG-104, D26).
   */
  iconBg?: IconTone;
  /** Show a right chevron (default: true) */
  showChevron?: boolean;
  /** Right-side custom element instead of chevron/value */
  right?: React.ReactNode;
  /** Destructive action styling */
  destructive?: boolean;
  /** Disabled state */
  disabled?: boolean;
  /** Whether to show bottom border (default: true) */
  showBorder?: boolean;
  /** Force dark background mode (light text on dark bg) */
  forceDark?: boolean;
  className?: string;
}

export function MenuRow({
  icon,
  label,
  subtitle,
  value,
  onPress,
  iconBg,
  showChevron = true,
  right,
  destructive = false,
  disabled = false,
  showBorder = true,
  forceDark = false,
  className,
}: MenuRowProps) {
  const { colorScheme } = useColorScheme();
  const isDark = forceDark || colorScheme === 'dark';

  const iconColor = destructive
    ? colors.error.DEFAULT
    : isDark ? colors.neutral[400] : colors.neutral[600];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className={`flex-row items-center py-3.5 ${showBorder ? (forceDark ? 'border-b border-white/[0.06]' : 'border-b border-neutral-100 dark:border-cuban-dark-border') : ''} ${disabled ? 'opacity-50' : ''} ${className ?? ''}`}
      style={({ pressed }) => ({
        opacity: pressed ? stateOpacity.pressedText : disabled ? 0.5 : 1,
      })}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={subtitle || undefined}
      accessibilityValue={!right && value ? { text: value } : undefined}
    >
      {/* Icon: the brand box (TG-104) when the row asks for one */}
      {iconBg ? (
        <IconTile icon={icon} tone={iconBg} destructive={destructive} forceDark={forceDark} />
      ) : (
        <View style={{ width: 24, alignItems: 'center' }}>
          <Ionicons name={icon} size={22} color={iconColor} />
        </View>
      )}

      {/* Label + optional subtitle */}
      <View className={`flex-1 ${iconBg ? 'ml-3' : 'ml-4'}`}>
        <Text
          variant="body"
          color={destructive ? 'error' : 'primary'}
          style={forceDark ? { color: destructive ? colors.error.onDark : '#f5f5f5' } : undefined}
        >
          {label}
        </Text>
        {subtitle && (
          <Text variant="caption" color="tertiary" className="mt-0.5"
            style={forceDark ? { color: colors.neutral[400] } : undefined}
          >
            {subtitle}
          </Text>
        )}
      </View>

      {/* Right side: custom element, value, or chevron */}
      {right ? (
        right
      ) : value ? (
        <Text variant="bodySmall" color="secondary" className="mr-1"
          style={forceDark ? { color: colors.neutral[400] } : undefined}
        >
          {value}
        </Text>
      ) : null}

      {showChevron && !right && (
        <Ionicons
          name="chevron-forward"
          size={18}
          color={colors.neutral[600]}
        />
      )}
    </Pressable>
  );
}
