import React from 'react';
import { Text as RNText, type TextProps, type TextStyle } from 'react-native';
import { useColorScheme } from 'nativewind';
import { cubanDark, cubanLight, screenTitleText } from '@tricigo/theme';

export interface ScreenTitleProps extends TextProps {
  children: React.ReactNode;
  /** White text for a header drawn over a fixed dark background. */
  inverse?: boolean;
}

/**
 * The title of a screen (TG-104): the rider home's Bricolage Grotesque, one size
 * for every screen of both apps. The style is inline on purpose: NativeWind
 * picks between classes by stylesheet order, not by the order they are written.
 */
export function ScreenTitle({ children, inverse, style, ...props }: ScreenTitleProps) {
  const { colorScheme } = useColorScheme();
  const tokens = colorScheme === 'dark' ? cubanDark : cubanLight;
  const color: TextStyle = { color: inverse ? '#FFFFFF' : tokens.ink.primary };
  return (
    <RNText accessibilityRole="header" maxFontSizeMultiplier={1.6} {...props} style={[screenTitleText, color, style]}>
      {children}
    </RNText>
  );
}
