import React from 'react';
import { View, Pressable, useWindowDimensions, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from 'nativewind';
import { Text } from './Text';
import { ScreenTitle } from './ScreenTitle';
import { colors, cubanLight } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { darkBackButton } from './headerColors';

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
   * Use on a fixed light background that does not follow the theme (Screen
   * bg="lightPrimary"): the light theme's title, subtitle and back button even
   * with the dark theme saved (TG-104 R1-05).
   */
  onLight?: boolean;
  /** Back button label for screen readers; «Volver» by default. */
  backLabel?: string;
  /**
   * Space under the header, 24 pt by default. Inline: a `mb-*` class passed in
   * `className` loses to the default by NativeWind's stylesheet order.
   */
  marginBottom?: number;
  /**
   * Cuts the title at this many lines. Only for a text somebody wrote that the page also says whole
   * (the subject of a ticket): a title of ours has every line it needs («Términos y Condiciones de
   * Servicio» takes three on a 320 dp phone with large text).
   */
  titleLines?: number;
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

// TG-104: one header for both apps. The back button is a 44 pt circle, and the
// title sits on a 44 pt line beside it, 52 pt in, so the title has the same
// place on every screen (a title too long for one line goes on below). A subtitle
// goes under that line, aligned with the
// title. Layout lives in plain style objects and the pressed color in the
// children function, as CLAUDE.md recommends for Pressable.
export const HEADER_BACK_SIZE = 44;
export const HEADER_TITLE_INSET = 52;
// The subject of a ticket longer than this is cut at two lines and goes whole on the page. A shorter one has every line
// it needs: how many depends on its letters and on the text size («REEMBOLSO NO PROCESADO» takes three on a 320 dp
// phone with large text), and nothing else says it whole.
export const HEADER_TITLE_FITS = 24;
// Beside the back button a 320 dp phone leaves 228 dp for the title. At the title's usual limit
// (1.6) the longest words, «Configuración» or «Notificaciones», need up to 264 dp and break in two.
const NARROW_WINDOW = 360;
const NARROW_TITLE_SCALE = { maxFontSizeMultiplier: 1.35 };
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center', minHeight: HEADER_BACK_SIZE };
const BACK_BOX: ViewStyle = {
  width: HEADER_BACK_SIZE,
  height: HEADER_BACK_SIZE,
  marginRight: HEADER_TITLE_INSET - HEADER_BACK_SIZE,
};
const BACK_FACE: ViewStyle = {
  width: HEADER_BACK_SIZE,
  height: HEADER_BACK_SIZE,
  borderRadius: HEADER_BACK_SIZE / 2,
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
  onLight,
  backLabel,
  marginBottom = 24,
  titleLines,
}: ScreenHeaderProps) {
  const { t } = useTranslation('common');
  const { colorScheme } = useColorScheme();
  const { width } = useWindowDimensions();
  const isDark = colorScheme === 'dark' && !onLight;
  const tone = light ? backButtonColors.onDark : isDark ? backButtonColors.dark : backButtonColors.light;
  return (
    <View className={className} style={{ marginBottom }}>
      <View style={LINE}>
        {onBack && (
          <Pressable
            onPress={onBack}
            style={BACK_BOX}
            accessibilityLabel={backLabel ?? t('back', { defaultValue: 'Volver' })}
            accessibilityRole="button"
          >
            {({ pressed }) => (
              <View style={[BACK_FACE, { backgroundColor: pressed ? tone.pressed : tone.face }]}>
                <Ionicons name="arrow-back" size={20} color={tone.icon} />
              </View>
            )}
          </Pressable>
        )}
        <View style={{ flex: 1 }}>
          <ScreenTitle
            inverse={light}
            onLight={onLight}
            numberOfLines={titleLines}
            {...(onBack && width < NARROW_WINDOW ? NARROW_TITLE_SCALE : null)}
          >
            {title}
          </ScreenTitle>
        </View>
        {rightAction && <View>{rightAction}</View>}
      </View>
      {subtitle ? (
        <Text
          variant="caption"
          color={light ? 'inverse' : 'secondary'}
          style={[
            { marginLeft: onBack ? HEADER_TITLE_INSET : 0 },
            light ? { opacity: 0.8 } : null,
            onLight && !light ? { color: cubanLight.ink.secondary } : null,
          ]}
          numberOfLines={1}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}
