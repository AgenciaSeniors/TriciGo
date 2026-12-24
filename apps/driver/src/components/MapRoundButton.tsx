import React from 'react';
import { Pressable, View, type AccessibilityRole } from 'react-native';
import { colors, darkColors } from '@tricigo/theme';
import type { MapThemeName } from '@tricigo/utils';

interface MapRoundButtonProps {
  /** Distance from the top of the screen; the buttons stack on the right edge. */
  top?: number;
  /** Distance from the bottom instead, for the one that floats over the sheet. */
  bottom?: number;
  /** The theme of the map under it. */
  theme?: MapThemeName;
  accessibilityLabel: string;
  accessibilityRole: AccessibilityRole;
  /** A toggle that is on is painted in the brand color. */
  active?: boolean;
  checked?: boolean;
  onPress: () => void;
  /** The icon, or a function that takes the colour the icon has to be. */
  children: React.ReactNode | ((ink: string) => React.ReactNode);
}

const { black, orange, white } = colors.brand;
const SURFACE = {
  light: { fill: white, border: colors.neutral[200], ink: black },
  dark: { fill: darkColors.card, border: colors.border.default, ink: white },
};

/**
 * A round button over the driver's map. The place and the size are a plain style
 * object on the Pressable and the paint goes in a View inside: from a style
 * function, iOS dropped them and only the icon was left, in the corner (TG-150).
 */
export function MapRoundButton({
  top, bottom, theme = 'dark', accessibilityLabel, accessibilityRole, active = false, checked, onPress, children,
}: MapRoundButtonProps) {
  // Black on the orange: white is 3.3:1 on it.
  const { fill, border, ink } = active ? { fill: orange, border: orange, ink: black } : SURFACE[theme];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityState={checked === undefined ? undefined : { checked }}
      accessibilityLabel={accessibilityLabel}
      style={{ position: 'absolute', top, bottom, right: 12, width: 44, height: 44 }}
    >
      {({ pressed }) => (
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: fill,
            borderWidth: 1,
            borderColor: border,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 4,
            opacity: pressed ? 0.7 : 1,
          }}
        >
          {typeof children === 'function' ? children(ink) : children}
        </View>
      )}
    </Pressable>
  );
}
