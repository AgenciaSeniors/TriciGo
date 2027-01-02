/**
 * ServiceIconButton — vehicle/service selection card.
 *
 * Replaces the old ServiceTypeCard with a cleaner layout: 3D render
 * of the vehicle + name only (no price). Used in the 5-column home
 * services grid.
 *
 * Reference: docs/DESIGN_CLIENT_HOME.md §4
 */
import React from 'react';
import { View, Image, StyleSheet, Platform } from 'react-native';
import { PlainText as RNText } from './PlainText';
import type { ImageSourcePropType } from 'react-native';
import { cubanLight, cubanDark } from '@tricigo/theme';
import { PressSink } from './motion';
import { isLargeText } from './largeText';

export interface ServiceIconButtonProps {
  icon: ImageSourcePropType;
  name: string;
  onPress?: () => void;
  /** Highlight this card (selected state) */
  active?: boolean;
  mode?: 'light' | 'dark';
  /** Set true if the row layout has 5 columns on a narrow phone — tightens padding */
  dense?: boolean;
}

/**
 * How many services go in a line of the home. Five fit while the longest name ("Mensajería", 62
 * points at the normal size) keeps nearly its size; six, larger text or a narrower phone go in threes.
 */
export function servicesPerRow(count: number, windowWidth: number, fontScale: number): number {
  return count <= 5 && windowWidth >= 350 && !isLargeText(fontScale) ? count : 3;
}

export function ServiceIconButton({
  icon,
  name,
  onPress,
  active = false,
  mode = 'light',
  dense = false,
}: ServiceIconButtonProps) {
  const tokens = mode === 'dark' ? cubanDark : cubanLight;

  return (
    <PressSink
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: active }}
      style={[
        styles.card,
        dense && styles.cardDense,
        {
          backgroundColor: tokens.bg.elev1,
          borderColor: active ? tokens.accent.orange : tokens.line,
          borderWidth: active ? 2 : 1,
        },
      ]}
    >
      <View style={[styles.iconWrap, dense && styles.iconWrapDense]}>
        <Image source={icon} style={styles.icon} resizeMode="contain" />
      </View>
      <RNText
        style={[
          styles.name,
          dense && styles.nameDense,
          { color: tokens.ink.primary },
        ]}
        // One word shrinks a little before it is cut; "Moto Deportiva" can take two lines.
        numberOfLines={name.includes(' ') ? 2 : 1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        maxFontSizeMultiplier={1.5}
      >
        {name}
      </RNText>
    </PressSink>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: 'center',
    ...Platform.select({
      web: { boxShadow: '0 2px 20px rgba(30,20,10,0.04), 0 1px 2px rgba(30,20,10,0.06)' } as object,
      default: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.04,
        shadowRadius: 6,
      },
    }),
  },
  cardDense: {
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 1,
  },
  iconWrap: {
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  iconWrapDense: {
    width: 54,
    height: 54,
    marginBottom: 6,
  },
  icon: {
    width: '100%',
    height: '100%',
  },
  name: {
    fontFamily: 'BricolageGrotesque_600SemiBold',
    fontSize: 13,
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  nameDense: {
    fontSize: 12,
  },
});
