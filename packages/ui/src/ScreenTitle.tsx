import React from 'react';
import { type TextProps, type TextStyle } from 'react-native';
import { PlainText as RNText } from './PlainText';
import { useColorScheme } from 'nativewind';
import { cubanDark, cubanLight, screenTitleText } from '@tricigo/theme';

export interface ScreenTitleProps extends TextProps {
  children: React.ReactNode;
  /** White text for a header drawn over a fixed dark background. */
  inverse?: boolean;
  /**
   * The light theme's ink whatever the theme: for a header drawn over a fixed
   * light background (TG-104 R1-05; the dark theme's ink there is 1.09:1).
   */
  onLight?: boolean;
}

/**
 * The title of a screen (TG-104): the rider home's Bricolage Grotesque, one size
 * for every screen of both apps. The style is inline on purpose: NativeWind
 * picks between classes by stylesheet order, not by the order they are written.
 */
export function ScreenTitle({ children, inverse, onLight, style, ...props }: ScreenTitleProps) {
  const { colorScheme } = useColorScheme();
  const tokens = colorScheme === 'dark' && !onLight ? cubanDark : cubanLight;
  const color: TextStyle = { color: inverse ? '#FFFFFF' : tokens.ink.primary };
  return (
    <RNText accessibilityRole="header" maxFontSizeMultiplier={1.6} {...props} style={[screenTitleText, color, style]}>
      {children}
    </RNText>
  );
}
