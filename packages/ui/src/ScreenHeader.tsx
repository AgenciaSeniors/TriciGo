import React from 'react';
import { View, Pressable, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from 'nativewind';
import { Text } from './Text';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { darkBackButton, headerInk, type HeaderScheme } from './headerColors';

export interface ScreenHeaderProps {
  title: string;
  /** Optional second line under the title — used for context like vehicle plate in chat. */
  subtitle?: string;
  onBack?: () => void;
  rightAction?: React.ReactNode;
  className?: string;
  /** Use on dark backgrounds — renders white text and translucent back button */
  light?: boolean;
  /**
   * The scheme of the page this header sits on, for screens that pick their
   * background themselves instead of following NativeWind (the driver's
   * sub-screens follow the phone, while NativeWind stays light there). When
   * set, the title, subtitle and back button take their colors from it.
   * Without it they follow NativeWind. `light` wins over it.
   */
  scheme?: HeaderScheme;
}

/**
 * Back button colors. Light keeps the look it always had; dark is the navy
 * button of headerColors.ts (TG-101). `onDark` is the `light` prop: a header
 * drawn over a fixed dark background, whatever the theme.
 */
const backButtonColors = {
  light: { face: colors.neutral[100], pressed: colors.neutral[200], icon: colors.neutral[900] },
  dark: darkBackButton,
  onDark: { face: 'rgba(255,255,255,0.2)', pressed: 'rgba(255,255,255,0.3)', icon: colors.brand.white },
} as const;

// The back button is a 40 pt circle in a 44 pt touch target that takes the room
// the circle alone had (40 pt and a 12 pt gap), so neither the circle nor the
// title moves. The 4 extra points go into the gap and below the row: the row
// centers its children, so a taller one would push a one-line title down, and
// above the row a ScrollView would cut them off on the screens that start with
// the header. Layout lives in plain style objects and the pressed color in the
// children function, as CLAUDE.md recommends for Pressable.
const BACK_SIZE = 40;
const BACK_TOUCH = 44;
const TITLE_INSET = 52;
const BACK_BOX: ViewStyle = {
  width: BACK_TOUCH,
  height: BACK_TOUCH,
  marginBottom: BACK_SIZE - BACK_TOUCH,
  marginRight: TITLE_INSET - BACK_TOUCH,
};
const BACK_FACE: ViewStyle = {
  width: BACK_SIZE,
  height: BACK_SIZE,
  borderRadius: BACK_SIZE / 2,
  alignItems: 'center',
  justifyContent: 'center',
};

export function ScreenHeader({
  title,
  subtitle,
  onBack,
  rightAction,
  className,
  light,
  scheme,
}: ScreenHeaderProps) {
  const { t } = useTranslation('common');
  const { colorScheme } = useColorScheme();
  const isDark = (scheme ?? colorScheme) === 'dark';
  const tone = light ? backButtonColors.onDark : isDark ? backButtonColors.dark : backButtonColors.light;
  // Only a pinned scheme needs inline colors: otherwise Text's own classes
  // already follow NativeWind.
  const ink = !light && scheme ? headerInk[scheme] : undefined;
  return (
    <View className={`flex-row items-center mb-6 ${className ?? ''}`}>
      {onBack && (
        <Pressable
          onPress={onBack}
          style={BACK_BOX}
          accessibilityLabel={t('back', { defaultValue: 'Volver' })}
          accessibilityRole="button"
        >
          {({ pressed }) => (
            <View style={[BACK_FACE, { backgroundColor: pressed ? tone.pressed : tone.face }]}>
              <Ionicons name="arrow-back" size={20} color={tone.icon} />
            </View>
          )}
        </Pressable>
      )}
      <View className="flex-1">
        <Text variant="h3" color={light ? 'inverse' : undefined} style={ink ? { color: ink.title } : undefined}>
          {title}
        </Text>
        {subtitle ? (
          <Text
            variant="caption"
            color={light ? 'inverse' : 'secondary'}
            style={light ? { opacity: 0.8 } : ink ? { color: ink.subtitle } : undefined}
            numberOfLines={1}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightAction && <View>{rightAction}</View>}
    </View>
  );
}
