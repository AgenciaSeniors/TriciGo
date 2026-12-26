import React from 'react';
import { Pressable, View, type AccessibilityRole } from 'react-native';
import { colors, cubanDark } from '@tricigo/theme';
import { MAP_ORNAMENT_ROW_WIDTH, type MapThemeName } from '@tricigo/utils';

interface MapRoundButtonProps {
  /** Distance from the top of the screen; the buttons stack on the right edge. */
  top?: number;
  /** The other side, for the one that would sit on that column (TG-110): beside the Mapbox logo and its "i", in the corner (TG-8). */
  side?: 'left' | 'right';
  /** Distance from the bottom instead, for the one that floats over the sheet. */
  bottom?: number;
  /** The theme of the map under it. */
  theme: MapThemeName;
  accessibilityLabel: string;
  accessibilityRole: AccessibilityRole;
  /** A toggle that is on is painted in the brand color. */
  active?: boolean;
  checked?: boolean;
  onPress: () => void;
  /** The icon, in the colour it is given. */
  children: (ink: string) => React.ReactNode;
}

const { black, orange, white } = colors.brand;
/** What floats over the map. Solid: a tint takes the colour of whatever street is under it. */
export const MAP_BUTTON_SURFACE = {
  light: { fill: white, border: colors.neutral[200], ink: black, quietInk: colors.neutral[600] },
  dark: { fill: cubanDark.bg.elev1, border: colors.border.default, ink: white, quietInk: colors.neutral[300] },
};

/** From the edge of the screen, in line with the header over the map. */
export const MAP_EDGE = 16;

/**
 * A round button over the driver's map. The place and the size are a plain style
 * object on the Pressable and the paint goes in a View inside: from a style
 * function, iOS dropped them and only the icon was left, in the corner (TG-150).
 */
export function MapRoundButton({
  top, bottom, side = 'right', theme, accessibilityLabel, accessibilityRole, active = false, checked, onPress, children,
}: MapRoundButtonProps) {
  // Black on the orange: white is 3.3:1 on it.
  const { fill, border, ink } = active ? { fill: orange, border: orange, ink: black } : MAP_BUTTON_SURFACE[theme];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityState={checked === undefined ? undefined : { checked }}
      accessibilityLabel={accessibilityLabel}
      style={{ position: 'absolute', top, bottom, ...(side === 'left' ? { left: MAP_ORNAMENT_ROW_WIDTH } : { right: MAP_EDGE }), width: 44, height: 44 }}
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
          {children(ink)}
        </View>
      )}
    </Pressable>
  );
}
