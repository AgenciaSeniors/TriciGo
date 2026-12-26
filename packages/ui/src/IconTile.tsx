import React, { type ComponentProps } from 'react';
import { View, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';

/** The brand icon box's tint (TG-104), the old `primary` tone of MenuRow. */
export const ICON_TILE_TINT = {
  light: 'rgba(255, 77, 0, 0.10)',
  dark: 'rgba(255, 77, 0, 0.15)',
} as const;

export type IconTone = 'primary' | 'success' | 'warning' | 'error' | 'info' | 'neutral';

const BRAND = { icon: colors.primary[500], ...ICON_TILE_TINT };

// Decision D26 (TG-104): the colours that say something stay, green for safe,
// amber for attention or a reward, red for what blocks or deletes. `info` and
// `neutral` only told one row from the next: those are the brand orange.
const TONES: Record<IconTone, { icon: string; light: string; dark: string }> = {
  primary: BRAND,
  info: BRAND,
  neutral: BRAND,
  success: { icon: colors.success.DEFAULT, light: 'rgba(16, 185, 129, 0.10)', dark: 'rgba(16, 185, 129, 0.15)' },
  warning: { icon: colors.warning.DEFAULT, light: 'rgba(245, 158, 11, 0.10)', dark: 'rgba(245, 158, 11, 0.15)' },
  error: { icon: colors.error.DEFAULT, light: 'rgba(239, 68, 68, 0.10)', dark: 'rgba(239, 68, 68, 0.15)' },
};

export interface IconTileProps {
  /** An outline Ionicons glyph (`*-outline`). */
  icon: ComponentProps<typeof Ionicons>['name'];
  /** Box side in pt; 38 by default, the size of every menu row. */
  size?: number;
  /** `success`, `warning` and `error` keep their colour; any other is the brand orange. */
  tone?: IconTone;
  /** A row that deletes or leaves keeps red. */
  destructive?: boolean;
  /** Draw as on a dark page whatever the theme. */
  forceDark?: boolean;
}

/**
 * The icon box of the menus in Perfil, Ajustes and Seguridad (TG-104): one box
 * for both apps, an orange tint with an orange outline icon, instead of a colour
 * and a size per row.
 */
export function IconTile({ icon, size = 38, tone = 'primary', destructive = false, forceDark = false }: IconTileProps) {
  const { colorScheme } = useColorScheme();
  const scheme = forceDark || colorScheme === 'dark' ? 'dark' : 'light';
  const paint = TONES[destructive ? 'error' : tone];
  const box: ViewStyle = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.27),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: paint[scheme],
  };
  return (
    <View style={box}>
      <Ionicons name={icon} size={Math.round(size * 0.52)} color={paint.icon} />
    </View>
  );
}
