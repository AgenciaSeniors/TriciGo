import React, { type ComponentProps } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import type { UserLevel } from '@tricigo/types';

interface TierColors {
  bg: string;
  text: string;
}

/**
 * Loyalty tier colors per theme. The shared StatusBadge only has colors for dark
 * backgrounds (text-yellow-400 on bg-yellow-900/40): on the light profile card
 * "Bronce" read at 1.35:1 (TG-88). Backgrounds are opaque so the ratio does not
 * depend on the card behind; every text reaches 4.5:1 on its background
 * (profile.screen.test.tsx measures what the screen renders).
 */
const TIER_COLORS: Record<'light' | 'dark', Record<UserLevel, TierColors>> = {
  light: {
    bronce: { bg: colors.primary[50], text: colors.primary[800] }, // 7.1:1
    plata: { bg: colors.neutral[100], text: colors.neutral[600] }, // 6.9:1
    oro: { bg: colors.warning.light, text: colors.warning.dark }, // 6.4:1
    platino: { bg: colors.info.light, text: colors.info.dark }, // 7.2:1
    diamante: { bg: colors.success.light, text: colors.success.dark }, // 6.8:1
  },
  dark: {
    bronce: { bg: '#3A2216', text: colors.primary[300] }, // 7.3:1
    plata: { bg: '#262D40', text: '#B7C4CF' }, // 7.7:1
    oro: { bg: '#3A2E12', text: '#FCD34D' }, // 9.2:1
    platino: { bg: '#1C2A4A', text: '#93C5FD' }, // 7.9:1
    diamante: { bg: '#0F3B2E', text: '#6EE7B7' }, // 8.2:1
  },
};

/** Paired with the color so the tier is never told by color alone. */
const TIER_ICON: Record<UserLevel, ComponentProps<typeof Ionicons>['name']> = {
  bronce: 'medal-outline',
  plata: 'medal-outline',
  oro: 'medal',
  platino: 'trophy',
  diamante: 'diamond',
};

interface TierBadgeProps {
  level: UserLevel;
  label: string;
  isDark: boolean;
}

/** The rider's loyalty tier (bronce → diamante) under their name on the profile. */
export function TierBadge({ level, label, isDark }: TierBadgeProps) {
  const palette = TIER_COLORS[isDark ? 'dark' : 'light'];
  const tier = palette[level] ? level : 'bronce';
  const { bg, text } = palette[tier];
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: bg }}
    >
      <Ionicons name={TIER_ICON[tier]} size={12} color={text} />
      <Text variant="badge" style={{ marginLeft: 4, color: text }}>
        {label}
      </Text>
    </View>
  );
}
