import React from 'react';
import { type TextProps } from 'react-native';
import { PlainText as RNText } from './PlainText';
import { useColorScheme } from 'nativewind';
import { cubanDark, cubanLight, sectionLabelText } from '@tricigo/theme';

export interface SectionLabelProps extends TextProps {
  children: React.ReactNode;
}

/**
 * A section label (TG-104): the rider home's «RECIENTES», mono caps in the
 * subtle ink. One label for every section of every screen of both apps,
 * instead of the mono orange, the sans grey and the small sans of before.
 */
export function SectionLabel({ children, style, ...props }: SectionLabelProps) {
  const { colorScheme } = useColorScheme();
  const tokens = colorScheme === 'dark' ? cubanDark : cubanLight;
  return (
    <RNText maxFontSizeMultiplier={1.6} {...props} style={[sectionLabelText, { color: tokens.ink.subtle }, style]}>
      {children}
    </RNText>
  );
}
