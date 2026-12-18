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

const DESTRUCTIVE_TINT = {
  light: 'rgba(239, 68, 68, 0.10)',
  dark: 'rgba(239, 68, 68, 0.15)',
} as const;

export interface IconTileProps {
  /** An outline Ionicons glyph (`*-outline`). */
  icon: ComponentProps<typeof Ionicons>['name'];
  /** Box side in pt; 38 by default, MenuRow's size. */
  size?: number;
  /** A row that deletes or leaves keeps red. */
  destructive?: boolean;
  /** Draw as on a dark page whatever the theme. */
  forceDark?: boolean;
}

/**
 * The icon box of the menus in Perfil, Ajustes and Seguridad (TG-104): one
 * orange tint with an orange outline icon, instead of a colour per row.
 */
export function IconTile({ icon, size = 38, destructive = false, forceDark = false }: IconTileProps) {
  const { colorScheme } = useColorScheme();
  const scheme = forceDark || colorScheme === 'dark' ? 'dark' : 'light';
  const box: ViewStyle = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.27),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: (destructive ? DESTRUCTIVE_TINT : ICON_TILE_TINT)[scheme],
  };
  return (
    <View style={box}>
      <Ionicons
        name={icon}
        size={Math.round(size * 0.52)}
        color={destructive ? colors.error.DEFAULT : colors.primary[500]}
      />
    </View>
  );
}
